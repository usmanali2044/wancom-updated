const centres = { Islamabad: [33.6938, 73.0652], Rawalpindi: [33.5651, 73.0169], Karachi: [24.8607, 67.0011] };

// Share the cache and upstream throttle across all staff using this process.
export function createLocationSearch({ fetcher = fetch, now = Date.now } = {}) {
  const cache = new Map();
  let nextRequestAt = 0;
  return async function searchLocations(query, city) {
    const key = `${city}:${query.toLowerCase()}`;
    const cached = cache.get(key);
    if (cached?.expires > now()) return cached.results;
    if (now() < nextRequestAt) throw Object.assign(new Error('Please wait a moment before searching again.'), { status: 429 });
    nextRequestAt = now() + 1000;
    try {
      const url = new URL(process.env.PHOTON_SEARCH_URL || 'https://photon.komoot.io/api/');
      const [lat, lon] = centres[city];
      url.search = new URLSearchParams({ q: `${query} ${city}`, lat, lon, countrycode: 'PK', limit: '5', lang: 'en' });
      const response = await fetcher(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'WANCOM-Coverage/1.0' },
        signal: AbortSignal.timeout(8000), redirect: 'error',
      });
      if (!response.ok) throw new Error('Geocoder unavailable');
      const body = await response.json();
      if (!Array.isArray(body.features)) throw new Error('Invalid geocoder response');
      const results = body.features.flatMap((feature) => {
        const [longitude, latitude] = feature.geometry?.coordinates || [];
        const p = feature.properties || {};
        if (feature.geometry?.type !== 'Point' || !Number.isFinite(latitude) || Math.abs(latitude) > 90
          || !Number.isFinite(longitude) || Math.abs(longitude) > 180 || p.countrycode?.toUpperCase() !== 'PK') return [];
        const label = [...new Set([p.name, p.street, p.district, p.city, p.state, p.country].filter((part) => typeof part === 'string' && part.trim()))].join(', ');
        return label ? [{ label, latitude, longitude }] : [];
      }).slice(0, 5);
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, { results, expires: now() + 5 * 60_000 });
      return results;
    } catch {
      throw Object.assign(new Error('Location search is unavailable. Try again or select a point on the map.'), { status: 503 });
    }
  };
}

export const searchLocations = createLocationSearch();
