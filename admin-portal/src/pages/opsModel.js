// Numbers for the operations dashboard. The page renders this object only,
// so a tile, a chart and a share cannot drift apart.

const number = new Intl.NumberFormat('en-PK');
const dayFormat = new Intl.DateTimeFormat('en-PK', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function addIsoDays(iso, amount) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10);
}

export function dayLabel(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return dayFormat.format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatCount(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return number.format(Number(value));
}

export function shareLabel(part, whole) {
  if (!whole) return '—';
  const pct = (Number(part) / Number(whole)) * 100;
  if (pct > 0 && pct < 0.1) return '<0.1%';
  return `${Math.round(pct)}%`;
}

export function denseCount(rows, start, days) {
  if (!start || !days) return [];
  const counts = new Map((rows || []).map((row) => [String(row.date).slice(0, 10), Number(row.count) || 0]));
  const series = [];
  let cursor = start;
  for (let index = 0; index < days; index += 1) {
    series.push({ date: cursor, count: counts.get(cursor) || 0, partial: index === days - 1 });
    cursor = addIsoDays(cursor, 1);
  }
  return series;
}

export function denseTraffic(rows, start, days) {
  if (!start || !days) return [];
  const byDate = new Map((rows || []).map((row) => [String(row.date).slice(0, 10), row]));
  const series = [];
  let cursor = start;
  for (let index = 0; index < days; index += 1) {
    const row = byDate.get(cursor);
    series.push({
      date: cursor,
      downloadGb: Number(row?.downloadGb) || 0,
      uploadGb: Number(row?.uploadGb) || 0,
      partial: index === days - 1,
    });
    cursor = addIsoDays(cursor, 1);
  }
  return series;
}

export function niceTicks(max, steps = 4) {
  if (!(max > 0)) return [0];
  const rough = max / steps;
  const power = 10 ** Math.floor(Math.log10(rough));
  const error = rough / power;
  const step = (error >= 7.5 ? 10 : error >= 3.5 ? 5 : error >= 1.5 ? 2 : 1) * power;
  const top = Math.ceil((max / step) - 1e-9) * step;
  const ticks = [];
  for (let value = 0; value <= top + step * 0.001; value += step) {
    const rounded = Math.round(value * 1000) / 1000;
    ticks.push(rounded);
    if (rounded >= top) break;
  }
  return ticks;
}

export function compactTick(value) {
  if (value >= 1_000_000) return `${Math.round(value / 100_000) / 10}M`;
  if (value >= 1000) return `${Math.round(value / 100) / 10}k`;
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 10) / 10);
}

function peak(series, read) {
  return series.reduce((best, point) => (read(point) >= read(best) ? point : best), series[0]);
}

export function present(payload = {}) {
  const total = Number(payload.total) || 0;
  const active = Number(payload.active) || 0;
  const expired = Number(payload.expired) || 0;
  const suspended = Number(payload.suspended) || 0;
  const online = Number(payload.online) || 0;
  const openComplaints = Number(payload.openComplaints) || 0;
  const rangeDays = Number(payload.rangeDays) || 0;
  const joined = denseCount(payload.joined, payload.rangeStart, rangeDays);
  const prior = denseCount(payload.joinedPrevious, payload.previousStart, rangeDays);
  const traffic = denseTraffic(payload.traffic, payload.rangeStart, rangeDays);
  const joinedTotal = joined.reduce((sum, day) => sum + day.count, 0);
  const priorTotal = prior.reduce((sum, day) => sum + day.count, 0);
  const finished = Math.max(joined.length - 1, 0);
  const finishedTotal = joined.slice(0, finished).reduce((sum, day) => sum + day.count, 0);
  const busiest = joined.length ? peak(joined, (day) => day.count) : null;
  const downTotal = traffic.reduce((sum, day) => sum + day.downloadGb, 0);
  const upTotal = traffic.reduce((sum, day) => sum + day.uploadGb, 0);
  const busiestDown = traffic.length ? peak(traffic, (day) => day.downloadGb) : null;
  const onlineByCity = new Map((payload.onlineByCity || []).map((row) => [row.city || 'Unassigned', Number(row.count) || 0]));
  const cities = new Map();
  for (const row of payload.byCity || []) {
    const name = row.city || 'Unassigned';
    const entry = cities.get(name) || { city: name, active: 0, expired: 0, suspended: 0, total: 0, online: onlineByCity.get(name) || 0 };
    const count = Number(row._count?._all) || 0;
    if (row.status === 'active' || row.status === 'expired' || row.status === 'suspended') entry[row.status] += count;
    entry.total += count;
    cities.set(name, entry);
  }
  const cityRows = [...cities.values()]
    .map((row) => ({ ...row, problem: row.total >= 8 && row.expired / row.total >= 0.15 }))
    .sort((a, b) => b.total - a.total || a.city.localeCompare(b.city));
  const sortedPackages = [...(payload.packages || [])].sort((a, b) => b.total - a.total || String(a.name).localeCompare(String(b.name)));
  const head = sortedPackages.slice(0, 8).map((row) => ({ ...row, share: shareLabel(row.total, total), folded: false }));
  const rest = sortedPackages.slice(8);
  if (rest.length) {
    const folded = rest.reduce((sum, row) => ({
      total: sum.total + Number(row.total || 0),
      active: sum.active + Number(row.active || 0),
      expired: sum.expired + Number(row.expired || 0),
      suspended: sum.suspended + Number(row.suspended || 0),
    }), { total: 0, active: 0, expired: 0, suspended: 0 });
    head.push({ id: null, name: 'Other', ...folded, pricePkr: 0, downloadMbps: 0, uploadMbps: 0, durationMonths: 0, share: shareLabel(folded.total, total), folded: true });
  }
  const tiles = [
    { id: 'online', label: 'Online', value: online, baseline: `${shareLabel(online, active)} of active`, problem: active >= 20 && online === 0, hint: 'PPPoE session updated in the last 10 minutes' },
    { id: 'active', label: 'Active', value: active, baseline: `${shareLabel(active, total)} of base`, problem: false, hint: 'Subscribers whose service is active' },
    { id: 'expired', label: 'Expired', value: expired, baseline: `${shareLabel(expired, total)} of base`, problem: total >= 20 && expired / total >= 0.08, hint: 'Flagged when expired subscribers reach 8% of the base, on a base of 20 or more' },
    { id: 'suspended', label: 'Suspended', value: suspended, baseline: `${shareLabel(suspended, total)} of base`, problem: total >= 20 && suspended / total >= 0.05, hint: 'Flagged when suspended subscribers reach 5% of the base, on a base of 20 or more' },
  ];
  return {
    total, active, expired, suspended, online, openComplaints,
    tiles,
    cityRows,
    cityTotal: cityRows.reduce((sum, row) => sum + row.total, 0),
    packages: head,
    packageTotal: sortedPackages.reduce((sum, row) => sum + Number(row.total || 0), 0),
    joins: {
      days: joined,
      prior,
      total: joinedTotal,
      priorTotal,
      finishedAvg: finished ? finishedTotal / finished : 0,
      busiest,
      delta: prior.length ? `prior ${formatCount(priorTotal)}` : null,
    },
    traffic: { days: traffic, down: downTotal, up: upTotal, peak: busiestDown },
    expiring: Number(payload.expiring) || 0,
    expiringProblem: Number(payload.expiring) >= 15 || (active >= 20 && Number(payload.expiring) / active >= 0.05),
    complaints: payload.complaints || { open: openComplaints, inProgress: 0, closed: 0 },
    highFeedback: Number(payload.highFeedback) || 0,
    rangeDays,
    rangeStart: payload.rangeStart || null,
    rangeEnd: joined.length ? addIsoDays(joined[joined.length - 1].date, 1) : null,
    asOf: payload.asOf || null,
  };
}
