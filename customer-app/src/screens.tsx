import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, NativeModules, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AreaServiceStatus } from './FieldServiceScreens';
import { BillingDownload } from './BillingDownload';
import { api, mbps, signOut, statusHint, statusLabel } from './lib/api';
import { downloadInternet } from './lib/speed-download';
import { refreshBilling } from './lib/billing';
import { checkoutProvider } from './lib/checkout-options';
import type { PackageInfo } from './store/auth';
import { useUi } from './store/ui';
import { Theme } from './theme';
import { BrandMark, Btn, Card, Field, Screen, TransferIcon, TransferStat } from './ui';

function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => (await api.get('/api/customer/me')).data,
    refetchInterval: 10000,
  });
}

const currency = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 });
const formatPkr = (value: string | number) => `PKR ${currency.format(Number(value))}`;
const dueDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' });
const formatDate = (date?: string | null) => date ? dueDate.format(new Date(date)) : '—';
const getBill = async () => (await api.get('/api/customer/me/bill')).data;

function PlanPrice({ t, plan }: { t: Theme; plan: PackageInfo }) {
  const discount = plan.discount;
  const period = (plan.durationMonths ?? 1) === 1 ? '/month' : ` / ${plan.durationMonths} months`;
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
    {discount ? <>
      <Text style={{ color: t.muted, textDecorationLine: 'line-through' }}>{formatPkr(plan.pricePkr)}</Text>
      <Text style={{ color: t.accent, fontWeight: '700' }}>{discount.type === 'percentage' ? `${discount.value}% off` : `${formatPkr(discount.amountPkr)} off`}</Text>
    </> : null}
    <Text style={{ color: t.text, fontWeight: '800' }}>{formatPkr(plan.netPricePkr ?? plan.pricePkr)}{period}</Text>
  </View>;
}

function AccountState({ t, label, value, tone }: { t: Theme; label: string; value: string; tone?: string }) {
  return <View style={accountStyles.state}>
    <Text style={{ color: t.muted, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    <Text style={{ color: tone ?? t.text, fontSize: 15, fontWeight: '800' }}>{value}</Text>
  </View>;
}

export function HomeScreen({ t }: { t: Theme }) {
  const account = useMe();
  const me = account.data;
  const go = useUi((s) => s.go);
  const bill = useQuery({ queryKey: ['bill'], queryFn: getBill, refetchInterval: 10000 });
  const speed = useQuery({
    queryKey: ['speed'],
    queryFn: async () => (await api.get('/api/customer/me/speed-tests')).data,
  });
  const last = speed.data?.[0];
  const amount = bill.data?.estimate === false ? bill.data.payablePkr : null;
  const firstInvoice = Boolean(bill.data?.openInvoice?.onboardingCustomerId);
  const statusColor = me?.status === 'active' ? t.accent : me?.status === 'suspended' ? t.danger : t.warning;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingBottom: 24 }}>
      <View style={[accountStyles.homeHeader, { borderBottomColor: t.border }]}>
        <View style={accountStyles.brandRow}>
          <BrandMark size={36} />
          <Text style={[accountStyles.homeBrand, { color: t.text }]}>WANCOM</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Open my profile" onPress={() => go('profile')}
          style={({ pressed }) => [accountStyles.profileButton, { backgroundColor: t.soft, opacity: pressed ? .7 : 1 }]}>
          <Text style={{ color: t.accent, fontWeight: '800' }}>{(me?.fullName || 'W')[0].toUpperCase()}</Text>
        </Pressable>
      </View>

      <View style={accountStyles.homeContent}>
        <View style={accountStyles.accountIntro}>
          {me?.city ? <Text style={[accountStyles.label, { color: t.accent }]}>{me.city}</Text> : null}
          <Text accessibilityRole="header" style={[accountStyles.homeName, { color: t.text }]}>{me?.fullName ?? 'My connection'}</Text>
        </View>
        <AreaServiceStatus t={t}/>
        {account.isError && !me ? <Card t={t}>
          <Text style={{ color: t.text, marginBottom: 9 }}>Your account details are temporarily unavailable.</Text>
          <Btn t={t} label="Retry account" kind="ghost" onPress={() => { void account.refetch(); }} />
        </Card> : null}
        <Card t={t} tone="mint" pad={18}>
          <Text style={[accountStyles.label, { color: t.muted }]}>Amount due</Text>
          <Text style={[accountStyles.amount, { color: t.text }]}>{amount == null ? bill.isPending ? 'Loading…' : 'Unavailable' : formatPkr(amount)}</Text>
          <Text style={{ color: t.muted, marginBottom: 12 }}>
            {firstInvoice ? 'Full first payment is required for activation.'
              : bill.data?.openInvoice?.dueAt ? `Due ${formatDate(bill.data.openInvoice.dueAt)}`
              : amount === 0 ? 'No open balance.' : 'View your invoices and payments.'}
          </Text>
          <Btn t={t} label={amount != null && amount > 0 ? 'Pay Bill' : 'View billing'} onPress={() => go('bill')} />
        </Card>

        <Card t={t}>
          <View style={accountStyles.planHeader}>
            <Text accessibilityRole="header" style={[accountStyles.label, { color: t.muted, marginBottom: 0 }]}>Current plan</Text>
            {me?.status ? <View style={[accountStyles.statusPill, { backgroundColor: t.bg }]}>
              <View style={[accountStyles.statusDot, { backgroundColor: statusColor }]}/>
              <Text style={{ color: statusColor, fontSize: 12, fontWeight: '800' }}>{statusLabel(me.status)}</Text>
            </View> : null}
          </View>
          <Text style={[accountStyles.sectionTitle, { color: t.text }]}>{me?.package ? mbps(me.package.downloadKbps) : '—'}</Text>
          {me?.package ? <><Text style={{ color: t.muted }}>{me.package.name}</Text><PlanPrice t={t} plan={me.package} /></> : null}
          <View style={[accountStyles.stateGrid, { borderColor: t.border }]}>
            <AccountState t={t} label="PPPoE session" value={me?.isOnline == null ? '—' : me.isOnline ? 'Online' : 'Offline'} tone={me?.isOnline ? t.accent : t.text} />
            <AccountState t={t} label="Subscription expiry" value={firstInvoice ? 'After activation' : formatDate(me?.expiresAt)} />
          </View>
          <Btn t={t} label="Manage plan" kind="ghost" onPress={() => go('package')} />
        </Card>
        {last ? <>
          <Text style={[accountStyles.sectionTitle, { color: t.text, marginVertical: 8 }]}>Last speed test</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TransferStat t={t} direction="download" value={String(last.downloadMbps)} unit="Mbps" />
            <TransferStat t={t} direction="upload" value={String(last.uploadMbps)} unit="Mbps" />
          </View>
        </> : null}
      </View>
    </ScrollView>
  );
}

const accountStyles = StyleSheet.create({
  homeHeader: { paddingTop: 48, paddingBottom: 10, paddingHorizontal: 16, gap: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  homeBrand: { fontSize: 16, fontWeight: '600', letterSpacing: -.2 },
  profileButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 2 },
  homeName: { fontWeight: '600', fontSize: 30, letterSpacing: -.6 },
  accountIntro: { marginBottom: 17 },
  homeContent: { paddingTop: 19, paddingHorizontal: 16 },
  planHeader: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' },
  statusPill: { flexDirection: 'row', gap: 6, alignItems: 'center', borderRadius: 2, paddingHorizontal: 9, paddingVertical: 5 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 13, fontWeight: '700', marginBottom: 5 },
  amount: { fontSize: 34, lineHeight: 40, fontWeight: '600', letterSpacing: -.8, marginBottom: 4 },
  sectionTitle: { fontSize: 20, fontWeight: '800', marginBottom: 4 },
  stateGrid: { borderTopWidth: 1, marginTop: 12, marginBottom: 8, paddingTop: 10, flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  state: { flex: 1, minWidth: 94, gap: 4 },
});

export function ActivityScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const history = useQuery({
    queryKey: ['customer-history'],
    queryFn: async () => (await api.get('/api/customer/me/history')).data,
  });
  const usage = useQuery({
    queryKey: ['usage'],
    queryFn: async () => (await api.get('/api/customer/me/usage')).data as {
      id: number;
      usageDate: string;
      downloadMb: number;
      uploadMb: number;
      downloadGb: number;
      uploadGb: number;
    }[],
  });
  const rows = usage.data ?? [];
  const recent = rows.slice(-7);
  const maxDownload = Math.max(1, ...recent.map((row) => Number(row.downloadGb) || 0));
  const totalDown = rows.reduce((sum, row) => sum + (Number(row.downloadGb) || 0), 0);
  const totalUp = rows.reduce((sum, row) => sum + (Number(row.uploadGb) || 0), 0);
  const weekday = new Intl.DateTimeFormat('en-PK', { weekday: 'short', timeZone: 'Asia/Karachi' });

  return (
    <Screen t={t} title="Internet usage" onBack={back}>
      {usage.isPending ? <Card t={t}><Text style={{ color: t.muted }}>Loading usage…</Text></Card> : usage.isError && !rows.length ?
        <Card t={t}>
          <Text style={{ color: t.text }}>Usage is temporarily unavailable.</Text>
          <Btn t={t} label="Retry usage" kind="ghost" onPress={() => { void usage.refetch(); }} />
        </Card> : !rows.length ?
        <Card t={t} tone="mint">
          <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>No usage recorded yet</Text>
          <Text style={{ color: t.muted, lineHeight: 21 }}>Daily usage appears after WANCOM records activity from your connection.</Text>
        </Card> :
        <>
          <Card t={t} tone="mint">
            <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>Usage overview</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 18 }}>
              <AccountState t={t} label="Total download" value={totalDown.toFixed(1) + ' GB'} />
              <AccountState t={t} label="Total upload" value={totalUp.toFixed(1) + ' GB'} />
            </View>
            <Text style={{ color: t.muted, fontWeight: '700', marginTop: 8 }}>Daily download (GB)</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {recent.map((row) => {
                const value = Number(row.downloadGb) || 0;
                const label = weekday.format(new Date(row.usageDate));
                return <View key={row.id} accessible accessibilityLabel={formatDate(row.usageDate) + ', ' + value + ' gigabytes'}
                  style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 6 }}>
                  <View style={{ height: 92, width: '100%', alignItems: 'center', justifyContent: 'flex-end', borderBottomWidth: 1, borderBottomColor: t.border }}>
                    <View style={{ height: 92 * value / maxDownload, width: '62%', borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: t.teal }}/>
                  </View>
                  <Text style={{ color: t.muted, fontSize: 11 }}>{label}</Text>
                </View>;
              })}
            </View>
          </Card>
          <Card t={t}>
            <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>Daily usage</Text>
            {[...rows].reverse().map((row) => <BillLine key={row.id} t={t} label={formatDate(row.usageDate)}
              value={Number(row.downloadGb).toFixed(2) + ' GB down · ' + Number(row.uploadGb).toFixed(2) + ' GB up'} />)}
          </Card>
        </>}
      <Card t={t}>
        <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>Account history</Text>
        {(history.data ?? []).map((item: any) => <View key={item.id}
          style={{ borderTopWidth: 1, borderColor: t.border, paddingTop: 10, gap: 4 }}>
          <Text style={{ color: t.text, fontWeight: '800', textTransform: 'capitalize' }}>{String(item.action).replaceAll('_', ' ')}</Text>
          <Text style={{ color: t.muted }}>{new Date(item.createdAt).toLocaleString()}</Text>
          {item.detail?.packageName ? <Text style={{ color: t.accent }}>{item.detail.packageName}</Text> : null}
          {item.detail?.addonCode ? <Text style={{ color: t.accent }}>{item.detail.addonCode}</Text> : null}
        </View>)}
        {history.isPending ? <Text style={{ color: t.muted }}>Loading account history…</Text> :
          history.isError ? <Btn t={t} label="Retry account history" kind="ghost" onPress={() => { void history.refetch(); }} /> :
          !history.data?.length ? <Text style={{ color: t.muted }}>No account history yet.</Text> : null}
      </Card>
    </Screen>
  );
}

export function MoreScreen({ t }: { t: Theme }) {
  const go = useUi((s) => s.go);
  const toggle = useUi((s) => s.toggleTheme);
  const dark = useUi((s) => s.dark);
  const items: { key: 'activity' | 'nas' | 'devices' | 'password' | 'bill' | 'profile'; title: string; sub: string }[] = [
    { key: 'activity', title: 'Activity', sub: 'Usage chart & history' },
    { key: 'bill', title: 'Pay Bill', sub: 'Balance & payments' },
    { key: 'nas', title: 'NAS / Session', sub: 'Your live connection' },
    { key: 'devices', title: 'ONU / Device', sub: 'Fiber ONU details' },
    { key: 'password', title: 'Password', sub: 'Change login password' },
    { key: 'profile', title: 'My Profile', sub: 'CNIC, address, phone' },
  ];
  return (
    <Screen t={t} title="More">
      <Card t={t}>
        <Text style={{ color: t.text, fontWeight: '800' }}>Connection Shift Request</Text>
        <Text style={{ color: t.muted }}>Start an application to shift your connection.</Text>
        <Btn t={t} label="Request Shift" onPress={() => go('shift')} />
      </Card>
      <Card t={t}>
        <Text style={{ color: t.text, fontWeight: '800' }}>WhatsApp Chat</Text>
        <Text style={{ color: t.muted }}>Talk to WANCOM support</Text>
        <Btn
          t={t}
          label="Open WhatsApp"
          onPress={async () => {
            const cfg = (await api.get('/api/customer/config')).data;
            Linking.openURL(`https://wa.me/${cfg.whatsappNumber}?text=${encodeURIComponent('Hello WANCOM support')}`);
          }}
        />
      </Card>
      <Card t={t} tone="mint">
        <Text style={{ color: t.text, fontWeight: '800' }}>WANCOM support</Text>
        <Text style={{ color: t.muted }}>Start a support chat or track a ticket.</Text>
        <Btn t={t} label="Open support" onPress={() => useUi.getState().setTab('complaints')} />
      </Card>
      {items.map((x) => (
        <Pressable key={x.key} onPress={() => go(x.key)}>
          <Card t={t}>
            <Text style={{ color: t.text, fontWeight: '800' }}>{x.title}</Text>
            <Text style={{ color: t.muted }}>{x.sub}</Text>
          </Card>
        </Pressable>
      ))}
      <Btn t={t} label={dark ? 'Light mode' : 'Dark mode'} kind="ghost" onPress={toggle} />
      <Btn
        t={t}
        label="Sign out"
        kind="danger"
        onPress={() => { void signOut().catch(() => {}); }}
      />
    </Screen>
  );
}

export function PackageScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const qc = useQueryClient();
  const { data: me } = useMe();
  const pkgs = useQuery({
    queryKey: ['packages'],
    queryFn: async () => (await api.get('/api/customer/packages')).data,
  });
  const up = useMutation({
    mutationFn: async (packageId: number) => (await api.post('/api/customer/me/upgrade', { packageId })).data,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['service-requests'] }); Alert.alert('Request sent', 'Your package request has been sent to WANCOM staff for approval.'); },
    onError: (error: any) => Alert.alert('Request failed', error?.response?.data?.message || 'Please try again.'),
  });
  const renewal = useMutation({
    mutationFn: async () => (await api.post('/api/customer/me/renewal')).data,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['service-requests'] }); Alert.alert('Request sent', 'Your renewal request has been sent for approval.'); },
    onError: (error: any) => Alert.alert('Request failed', error?.response?.data?.message || 'Please try again.'),
  });
  const requests = useQuery({
    queryKey: ['service-requests'],
    queryFn: async () => (await api.get('/api/customer/me/service-requests')).data,
    refetchInterval: 5000,
  });
  const pendingFor = (packageId: number) => (requests.data ?? []).find((request: any) => request.status === 'pending' && request.requestedPackageId === packageId);
  const confirmPackage = (p: any) => Alert.alert(
    p.downloadKbps > (me?.package?.downloadKbps ?? 0) ? 'Confirm package upgrade' : 'Confirm package downgrade',
    `Current: ${me?.package?.name ?? 'None'}\nRequested: ${p.name}\nMonthly package: Rs ${p.netPricePkr ?? p.pricePkr}\nInstallation fee: Rs 0 (existing subscriber)\n\nAny selected discount will appear after staff approval.`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm & send', onPress: () => up.mutate(p.id) }],
  );
  const confirmRenewal = () => Alert.alert(
    'Confirm renewal request',
    `Package: ${me?.package?.name ?? 'Current package'}\nMonthly package: Rs ${me?.package?.netPricePkr ?? me?.package?.pricePkr ?? 0}\nInstallation fee: Rs 0 (existing subscriber)\n\nSend this request to WANCOM staff?`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm & send', onPress: () => renewal.mutate() }],
  );
  return (
    <Screen t={t} title="Packages & renewal" onBack={back}>
      <View>
        <Card t={t} tone="mint">
          <Text style={{ color: t.muted, fontWeight: '800' }}>Current package</Text>
          <Text style={{ color: t.text, fontSize: 26, fontWeight: '900' }}>{mbps(me?.package?.downloadKbps)}</Text>
          {me?.package ? <><Text style={{ color: t.text }}>{me.package.name}</Text><PlanPrice t={t} plan={me.package} /></> : null}
          <Btn t={t} label="Request renewal" loading={renewal.isPending} onPress={confirmRenewal} />
        </Card>
        {(pkgs.data ?? []).map((p: any) => (
          <Card t={t} key={p.id}>
            <Text style={{ color: t.text, fontWeight: '800' }}>{p.name}</Text>
            <Text style={{ color: t.muted }}>{mbps(p.downloadKbps)} down · {mbps(p.uploadKbps)} up</Text>
            <PlanPrice t={t} plan={p} />
            <Text style={{ color: t.muted }}>Installation: Rs 0 for existing customers · New connection fee Rs {p.installationFeePkr}</Text>
            <Btn
              t={t}
              label={me?.package?.id === p.id ? 'Current package' : pendingFor(p.id) ? 'Request pending' : p.downloadKbps > (me?.package?.downloadKbps ?? 0) ? 'Request upgrade' : 'Request downgrade'}
              loading={up.isPending}
              disabled={me?.package?.id === p.id || Boolean(pendingFor(p.id))}
              onPress={() => confirmPackage(p)}
            />
          </Card>
        ))}
        {(requests.data ?? []).length ? <Card t={t}>
          <Text style={{ color: t.text, fontWeight: '900', marginBottom: 8 }}>My requests</Text>
          {(requests.data ?? []).slice(0, 8).map((request: any) => <View key={request.id} style={{ marginBottom: 8 }}>
            <Text style={{ color: t.text, fontWeight: '700', textTransform: 'capitalize' }}>{request.type}: {request.requestedPackage?.name ?? request.addonType?.name ?? request.currentPackage?.name}</Text>
            <Text style={{ color: request.status === 'approved' ? t.ok : request.status === 'rejected' ? t.danger : t.warning, textTransform: 'capitalize' }}>{request.status}</Text>
          </View>)}
        </Card> : null}
      </View>
    </Screen>
  );
}

export function AddonsScreen({ t, asTab }: { t: Theme; asTab?: boolean }) {
  const back = useUi((s) => s.back);
  const qc = useQueryClient();
  const types = useQuery({ queryKey: ['addon-types'], queryFn: async () => (await api.get('/api/customer/addon-types')).data });
  const mine = useQuery({ queryKey: ['addons'], queryFn: async () => (await api.get('/api/customer/me/addons')).data, refetchInterval: 5000 });
  const req = useMutation({
    mutationFn: async (addonCode: string) => (await api.post('/api/customer/me/addons', { addonCode })).data,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['addons'] }); qc.invalidateQueries({ queryKey: ['service-requests'] }); qc.invalidateQueries({ queryKey: ['bill'] }); Alert.alert('Request sent', 'Your additional service request has been sent to WANCOM staff for approval.'); },
    onError: (error: any) => Alert.alert('Request failed', error?.response?.data?.message || 'Please try again.'),
  });
  const labels: Record<string, string> = { ott: 'OTT Bundle', static_ip: 'Static IP', voip: 'Voice over IP (VoIP)' };
  return (
    <Screen t={t} title="Add-ons" onBack={asTab ? undefined : back}>
      {(types.data ?? []).map((a: any) => {
        const have = (mine.data ?? []).find((x: any) => x.addonCode === a.code);
        const unavailable = have?.status === 'active' || have?.status === 'pending';
        const confirmAddon = () => Alert.alert(
          'Confirm additional service',
          `${labels[a.code] ?? a.name}\nMonthly charge: Rs ${a.pricePkr}\nInstallation fee: Rs 0\n\nAfter approval, this amount will be added to your next monthly bill.`,
          [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm & send', onPress: () => req.mutate(a.code) }],
        );
        return (
          <Card t={t} key={a.code}>
            <Text style={{ color: t.text, fontWeight: '800' }}>{labels[a.code] ?? a.name}</Text>
            <Text style={{ color: t.muted }}>{a.description} · Rs {a.pricePkr}</Text>
            <Text style={{ color: t.accent }}>{have ? have.status : 'Not subscribed'}</Text>
            <Btn t={t} label={have?.status === 'active' ? 'Already active' : have?.status === 'pending' ? 'Request pending' : 'Request service'} loading={req.isPending} disabled={unavailable} onPress={confirmAddon} />
          </Card>
        );
      })}
    </Screen>
  );
}

export function SpeedScreen({ t, asTab }: { t: Theme; asTab?: boolean }) {
  const go = useUi((state) => state.go);
  const back = useUi((s) => s.back);
  const [phase, setPhase] = useState<'idle' | 'ping' | 'download' | 'upload' | 'done'>('idle');
  const [live, setLive] = useState(0);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ pingMs: number; downloadMbps: number; uploadMbps: number } | null>(null);
  const hist = useQuery({ queryKey: ['speed'], queryFn: async () => (await api.get('/api/customer/me/speed-tests')).data });

  const fmt = (n: number) => Number(Math.min(n, 9999).toFixed(1));


  const run = async () => {
    setResult(null);
    setLive(0);
    setError('');
    try {
      setPhase('ping');
      const pings: number[] = [];
      for (let i = 0; i < 4; i++) {
        const t0 = Date.now();
        await fetch(`https://www.cloudflare.com/cdn-cgi/trace?r=${Date.now()}`);
        pings.push(Date.now() - t0);
      }
      const pingMs = Math.round(pings.reduce((a, b) => a + b, 0) / pings.length);

      setPhase('download');
      const sizes = [500000, 1000000, 1500000, 2000000, 2500000, 3000000];
      let total = 0;
      const d0 = Date.now();
      for (const size of sizes) {
        const buf = await downloadInternet(size);
        total += buf.byteLength;
        const sec = Math.max((Date.now() - d0) / 1000, 0.25);
        setLive(fmt((total * 8) / sec / 1_000_000));
      }
      const downloadMbps = fmt((total * 8) / Math.max((Date.now() - d0) / 1000, 0.25) / 1_000_000);

      setPhase('upload');
      setLive(0);
      // Keep each POST under ~80KB so we never hit 413 Payload Too Large
      const chunk = 'x'.repeat(60000);
      let uploaded = 0;
      const u0 = Date.now();
      for (let i = 0; i < 10; i++) {
        await api.post('/api/customer/me/speed-upload', { blob: chunk });
        uploaded += chunk.length;
        const sec = Math.max((Date.now() - u0) / 1000, 0.25);
        setLive(fmt((uploaded * 8) / sec / 1_000_000));
      }
      const uploadMbps = fmt((uploaded * 8) / Math.max((Date.now() - u0) / 1000, 0.25) / 1_000_000);

      const body = { pingMs, downloadMbps, uploadMbps };
      await api.post('/api/customer/me/speed-tests', body);
      setResult(body);
      setPhase('done');
      hist.refetch();
    } catch (e: any) {
      const status = e?.response?.status;
      if (status === 413) {
        setError('Upload too large (413). Update API and try again.');
      } else {
        setError(e?.message ?? 'Speed test failed. Check internet and try again.');
      }
      setPhase('idle');
    }
  };

  const running = phase !== 'idle' && phase !== 'done';
  const phaseLabel =
    phase === 'ping'
      ? 'Measuring ping…'
      : phase === 'download'
        ? 'Testing download…'
        : phase === 'upload'
          ? 'Testing upload…'
          : phase === 'done'
            ? 'Done'
            : 'About 10–20 seconds';

  return (
    <Screen t={t} title="Speed test" onBack={asTab ? undefined : back}>
      <Card t={t}>
        <Text style={{ color: t.text, fontWeight: '800' }}>Wi-Fi Room Check</Text>
        <Text style={{ color: t.muted }}>Compare speed near your router and in different rooms.</Text>
        <Btn t={t} kind="ghost" label="Open room check" disabled={running} onPress={() => go('wifiRooms')}/>
      </Card>
      <Card t={t} tone="mint">
        <View style={{ alignItems: 'center', paddingVertical: 5 }}>
          <View
            style={{
              width: '78%',
              maxWidth: 212,
              aspectRatio: 1,
              borderRadius: 110,
              borderWidth: 7,
              borderColor: running ? t.teal : t.border,
              backgroundColor: t.card,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: t.muted, fontWeight: '700' }}>
              {phase === 'download' ? 'Download' : phase === 'upload' ? 'Upload' : phase === 'ping' ? 'Ping' : 'Mbps'}
            </Text>
            <Text style={{ color: t.text, fontSize: 43, fontWeight: '900' }}>
              {phase === 'ping' ? '…' : phase === 'done' ? result?.downloadMbps ?? '—' : live || '—'}
            </Text>
            <Text style={{ color: t.muted, textAlign: 'center', paddingHorizontal: 16 }}>{phaseLabel}</Text>
          </View>
          {error ? <Text style={{ color: t.danger, marginTop: 10, textAlign: 'center' }}>{error}</Text> : null}
          <View style={{ marginTop: 18, width: '100%' }}>
            <Btn t={t} label={running ? 'Testing…' : phase === 'done' ? 'Test again' : 'Start test'} loading={running} onPress={run} />
          </View>
        </View>
      </Card>

      <View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[
            ['Ping', result ? `${result.pingMs} ms` : '—'],
            ['Download', result ? `${result.downloadMbps} Mbps` : '—'],
            ['Upload', result ? `${result.uploadMbps} Mbps` : '—'],
          ].map(([k, v]) => (
            <View
              key={k}
              style={{
                flex: 1,
                backgroundColor: t.card,
                borderRadius: 16,
                padding: 12,
                borderWidth: 1,
                borderColor: t.border,
                alignItems: 'center',
              }}
            >
              {k === 'Download' || k === 'Upload' ? (
                <TransferIcon direction={k === 'Download' ? 'download' : 'upload'} color={t.accent} />
              ) : <View style={{ height: 22 }} />}
              <Text style={{ color: t.muted, fontWeight: '700', fontSize: 12 }}>{k}</Text>
              <Text style={{ color: t.text, fontWeight: '900', fontSize: 15, marginTop: 4, textAlign: 'center' }}>{v}</Text>
            </View>
          ))}
        </View>
        <Text style={{ color: t.muted, marginTop: 12, marginBottom: 8, fontWeight: '800' }}>Recent tests</Text>
        {(hist.data ?? []).slice(0, 5).map((r: any) => (
          <Card t={t} key={r.id}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <TransferIcon direction="download" color={t.accent} />
                <Text accessibilityLabel={`Download ${r.downloadMbps} megabits per second`} style={{ color: t.text }}>{r.downloadMbps} Mbps</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <TransferIcon direction="upload" color={t.accent} />
                <Text accessibilityLabel={`Upload ${r.uploadMbps} megabits per second`} style={{ color: t.text }}>{r.uploadMbps} Mbps</Text>
              </View>
              <Text style={{ color: t.text }}>Ping {r.pingMs ?? '—'} ms</Text>
            </View>
            <Text style={{ color: t.muted }}>{new Date(r.testedAt).toLocaleString()}</Text>
          </Card>
        ))}
        {hist.isPending ? <Text style={{ color: t.muted }}>Loading recent tests…</Text> :
          hist.isError ? <Btn t={t} label="Retry test history" kind="ghost" onPress={() => { void hist.refetch(); }} /> :
          !hist.data?.length ? <Text style={{ color: t.muted }}>Your speed tests will appear here.</Text> : null}
      </View>
    </Screen>
  );
}

export function NasScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const q = useQuery({ queryKey: ['session'], queryFn: async () => (await api.get('/api/customer/me/session')).data });
  const s = q.data;
  return (
    <Screen t={t} title="NAS / Session" onBack={back}>
      <Card t={t}>
        <Text style={{ color: s?.isOnline ? t.ok : t.warning, fontWeight: '900' }}>{s?.isOnline ? 'ONLINE' : 'OFFLINE'}</Text>
        <Text style={{ color: t.text }}>User: {s?.username ?? '-'}</Text>
        <Text style={{ color: t.text }}>Framed IP: {s?.framedIp ?? '-'}</Text>
        <Text style={{ color: t.text }}>NAS IP: {s?.nasIp ?? '-'}</Text>
        <Text style={{ color: t.muted }}>This is your live internet session on the WANCOM network.</Text>
        <Btn t={t} label="Refresh" kind="ghost" onPress={() => q.refetch()} />
      </Card>
    </Screen>
  );
}

export function PasswordScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const [currentPassword, setC] = useState('');
  const [newPassword, setN] = useState('');
  const [msg, setMsg] = useState('');
  const mut = useMutation({
    mutationFn: async () => (await api.post('/api/customer/me/password', { currentPassword, newPassword })).data,
    onSuccess: () => setMsg('Password updated. Use it next time you log in.'),
    onError: (e: any) => setMsg(e?.response?.data?.message ?? 'Failed'),
  });
  return (
    <Screen t={t} title="Password" onBack={back} form>
      <Card t={t}>
        <Text style={{ color: t.muted }}>Change the password you use to sign in to the WANCOM app.</Text>
        <Field t={t} value={currentPassword} onChange={setC} placeholder="Current password" secure autoComplete="current-password" />
        <Field t={t} value={newPassword} onChange={setN} placeholder="New password" secure autoComplete="new-password" />
        <Btn t={t} label="Update" loading={mut.isPending} onPress={() => mut.mutate()} />
        {msg ? <Text style={{ color: t.accent }}>{msg}</Text> : null}
      </Card>
    </Screen>
  );
}

const FEEDBACK_TYPES = [
  { key: 'overall', label: 'Overall Feedback', help: 'Your overall WANCOM experience' },
  { key: 'service', label: 'Service Feedback', help: 'An active add-on you purchased' },
  { key: 'package', label: 'Package Feedback', help: 'Your current internet package' },
  { key: 'technician', label: 'Technician Feedback', help: 'Your technician experience' },
] as const;

export function FeedbackScreen({ t, asTab }: { t: Theme; asTab?: boolean }) {
  const back = useUi((s) => s.back);
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [feedbackType, setFeedbackType] = useState<(typeof FEEDBACK_TYPES)[number]['key']>('overall');
  const [serviceCode, setServiceCode] = useState('');
  const [body, setB] = useState('');
  const services = useQuery({ queryKey: ['addons'], queryFn: async () => (await api.get('/api/customer/me/addons')).data });
  const activeServices = (services.data ?? []).filter((item: any) => item.status === 'active');
  const list = useQuery({ queryKey: ['feedback'], queryFn: async () => (await api.get('/api/customer/me/feedback')).data });
  const mut = useMutation({
    mutationFn: async () => (await api.post('/api/customer/me/feedback', { feedbackType, serviceCode: feedbackType === 'service' ? serviceCode : undefined, body })).data,
    onSuccess: () => {
      setB('');
      qc.invalidateQueries({ queryKey: ['feedback'] });
      Alert.alert('Feedback sent', 'Your feedback and sentiment analysis are now available to the authorized WANCOM team.');
    },
    onError: (error: any) => Alert.alert('Could not send feedback', error?.response?.data?.message || 'Please try again.'),
  });
  const submit = () => {
    if (!body.trim()) return Alert.alert('Feedback required', 'Please write your feedback first.');
    if (feedbackType === 'service' && !serviceCode) return Alert.alert('Select a service', 'Choose one of your active services.');
    mut.mutate();
  };
  return (
    <Screen t={t} title="Feedback" onBack={asTab ? undefined : back} form>
      <Card t={t}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '900' }}>What would you like to review?</Text>
        {FEEDBACK_TYPES.map((item) => {
          const selected = feedbackType === item.key;
          return <Pressable key={item.key} onPress={() => { setFeedbackType(item.key); setServiceCode(''); }} style={{ borderWidth: 1, borderColor: selected ? t.teal : t.border, backgroundColor: selected ? `${t.teal}18` : t.bg, padding: 13, borderRadius: 14, marginTop: 9 }}>
            <Text style={{ color: t.text, fontWeight: '800' }}>{item.label}</Text>
            <Text style={{ color: t.muted, fontSize: 12, marginTop: 2 }}>{item.help}</Text>
          </Pressable>;
        })}
        {feedbackType === 'service' ? <View style={{ marginTop: 10 }}>
          <Text style={{ color: t.text, fontWeight: '800' }}>Select your active service</Text>
          {activeServices.length ? activeServices.map((item: any) => <Pressable key={item.addonCode} onPress={() => setServiceCode(item.addonCode)} style={{ borderWidth: 1, borderColor: serviceCode === item.addonCode ? t.teal : t.border, padding: 12, borderRadius: 12, marginTop: 8 }}><Text style={{ color: t.text, fontWeight: '700' }}>{item.addonType?.name || item.addonCode}</Text></Pressable>) : <Text style={{ color: t.muted, marginTop: 8 }}>You do not have an active add-on yet.</Text>}
        </View> : null}
        {feedbackType === 'package' ? <Text style={{ color: t.muted, marginTop: 10 }}>Current package: <Text style={{ color: t.text, fontWeight: '800' }}>{me?.package?.name || 'Not assigned'}</Text></Text> : null}
        {feedbackType === 'technician' ? <Text style={{ color: t.muted, marginTop: 10 }}>Technician selection will be added when technician records are available.</Text> : null}
        <Field t={t} value={body} onChange={setB} placeholder="Write your feedback" multiline />
        <Btn t={t} label="Send feedback" loading={mut.isPending} onPress={submit} />
      </Card>
      {(list.data ?? []).map((c: any) => (
        <Card t={t} key={c.id}>
          <Text style={{ color: t.text, fontWeight: '800', textTransform: 'capitalize' }}>{c.feedbackType || 'Overall'} Feedback{c.feedbackReferenceName ? ` · ${c.feedbackReferenceName}` : ''}</Text>
          <Text style={{ color: t.muted, marginTop: 4 }}>{c.body}</Text>
          <Text style={{ color: t.muted, marginTop: 6 }}>{new Date(c.createdAt).toLocaleDateString()}</Text>
        </Card>
      ))}
    </Screen>
  );
}

export function DevicesScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const q = useQuery({ queryKey: ['devices'], queryFn: async () => (await api.get('/api/customer/me/devices')).data });
  return (
    <Screen t={t} title="ONU / Device" onBack={back}>
      {(q.data ?? []).map((d: any) => (
        <Card t={t} key={d.id}>
          <Text style={{ color: t.text, fontWeight: '800' }}>{d.model}</Text>
          <Text style={{ color: t.text }}>Serial {d.serial}</Text>
          <Text style={{ color: t.accent }}>{d.status}</Text>
        </Card>
      ))}
    </Screen>
  );
}

function BillLine({ t, label, value }: { t: Theme; label: string; value: string }) {
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingVertical: 5 }}>
    <Text style={{ color: t.muted, flexShrink: 1 }}>{label}</Text>
    <Text style={{ color: t.text, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
  </View>;
}

export function BillScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const queryClient = useQueryClient();
  const checkoutKey = useRef<{ invoiceId: number; key: string } | null>(null);
  const checkoutPending = useRef<number | null>(null);
  const checkoutReturn = useUi((s) => s.checkoutReturn);
  const billingRefreshUntil = useUi((s) => s.billingRefreshUntil);
  const [elapsedCheck, setElapsedCheck] = useState(Date.now);
  const checkingPayment = billingRefreshUntil > elapsedCheck;
  const invoiceId = checkoutReturn?.invoiceId;

  useEffect(() => {
    if (!billingRefreshUntil) return;
    const timer = setTimeout(() => setElapsedCheck(billingRefreshUntil), Math.max(0, billingRefreshUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [billingRefreshUntil]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const attemptedInvoice = checkoutPending.current;
      if (state !== 'active' || attemptedInvoice == null) return;
      checkoutPending.current = null;
      if (!useUi.getState().checkoutReturn?.invoiceId) {
        useUi.setState({ checkoutReturn: { invoiceId: attemptedInvoice, outcome: 'unknown' } });
      }
      void refreshBilling(queryClient);
    });
    return () => subscription.remove();
  }, [queryClient]);

  const capabilities = useQuery({
    queryKey: ['checkout-capabilities'],
    queryFn: async () => (await api.get('/api/customer/me/checkout-capabilities')).data,
    refetchOnMount: 'always',
    refetchInterval: 10000,
  });
  const checkout = useMutation({
    mutationFn: async (payInvoiceId: number) => {
      if (checkoutKey.current?.invoiceId !== payInvoiceId) {
        checkoutKey.current = { invoiceId: payInvoiceId, key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` };
      }
      const provider = checkoutProvider(capabilities.data, payInvoiceId);
      if (!provider) throw new Error('Online payment options are unavailable. Refresh and try again.');
      const safepay = provider === 'safepay';
      const { data } = safepay
        ? await api.post('/api/customer/me/safepay-checkout', { invoiceId: payInvoiceId })
        : await api.post('/api/customer/me/stripe-checkout', { invoiceId: payInvoiceId, idempotencyKey: checkoutKey.current.key });
      const expectedHost = safepay ? 'https://sandbox.api.getsafepay.com/embedded/' : 'https://checkout.stripe.com/';
      if (typeof data.url !== 'string' || !data.url.startsWith(expectedHost)) {
        throw new Error('Invalid checkout address');
      }
      useUi.setState({ checkoutReturn: null, billingRefreshUntil: 0 });
      checkoutPending.current = payInvoiceId;
      if (Platform.OS === 'android' && NativeModules.CheckoutBrowser) {
        await NativeModules.CheckoutBrowser.open(data.url);
      } else {
        await Linking.openURL(data.url);
      }
    },
    onError: (error: any) => {
      checkoutPending.current = null;
      if (error.response?.status === 409) checkoutKey.current = null;
      Alert.alert('Checkout unavailable', error.response?.data?.message || error.message);
    },
  });

  const bill = useQuery({
    queryKey: ['bill'], queryFn: getBill,
    refetchInterval: () => Date.now() < billingRefreshUntil ? 2000 : 10000,
  });
  const [invoicePage, setInvoicePage] = useState(1);
  const [paymentPage, setPaymentPage] = useState(1);
  const invoices = useQuery({
    queryKey: ['invoices', invoicePage],
    queryFn: async () => (await api.get('/api/customer/me/invoices', { params: { page: invoicePage } })).data,
    refetchInterval: () => Date.now() < billingRefreshUntil ? 2000 : 10000,
  });
  const payments = useQuery({
    queryKey: ['payments', paymentPage],
    queryFn: async () => (await api.get('/api/customer/me/payments', { params: { page: paymentPage } })).data,
    refetchInterval: () => Date.now() < billingRefreshUntil ? 2000 : false,
  });
  const credit = useQuery({
    queryKey: ['credit'],
    queryFn: async () => (await api.get('/api/customer/me/credit')).data,
  });
  const verification = useQuery({
    queryKey: ['checkout-invoice', invoiceId],
    queryFn: async () => {
      if (checkoutProvider(capabilities.data, invoiceId) === 'safepay') {
        const { data } = await api.post('/api/customer/me/safepay-verify', { invoiceId });
        if (data.paid) void queryClient.invalidateQueries({ queryKey: ['bill'] });
      }
      return (await api.get(`/api/customer/me/invoices/${invoiceId}`)).data;
    },
    enabled: invoiceId != null && capabilities.isSuccess,
    refetchInterval: ({ state }) => Date.now() < billingRefreshUntil && state.data?.status !== 'paid' ? 2000 : false,
  });

  const b = bill.data;
  const openInvoice = b?.openInvoice || (invoices.data?.items || []).find((i: any) => ['issued', 'partial', 'overdue'].includes(i.status));
  const hasConfirmedBill = b?.estimate === false;
  const payable = hasConfirmedBill ? b.payablePkr : null;
  const provider = checkoutProvider(capabilities.data, openInvoice?.id);
  const safepayDemo = provider === 'safepay';
  const canPay = openInvoice?.id && Number(openInvoice.balanceDue) > 0 && provider != null && !capabilities.isError;
  let paymentState: { title: string; detail: string; tone: string } | null = null;

  if (checkoutReturn) {
    if (verification.data?.status === 'paid') {
      paymentState = { title: 'Paid', detail: `${verification.data.invoiceNumber} is confirmed by WANCOM Billing.`, tone: t.accent };
    } else if (verification.isError) {
      paymentState = { title: 'Payment status unavailable', detail: 'Refresh to check the invoice again.', tone: t.text };
    } else if (checkoutReturn.outcome === 'cancelled' && verification.isSuccess) {
      paymentState = { title: 'Payment incomplete', detail: 'Checkout was closed. Review your invoice below.', tone: t.danger };
    } else if (checkingPayment) {
      paymentState = { title: 'Confirming payment', detail: 'Checking the latest invoice status with WANCOM Billing.', tone: t.text };
    } else {
      paymentState = { title: 'Payment not confirmed', detail: invoiceId ? 'Check the latest invoice status before trying again.' : 'Review your invoice and payment history below.', tone: t.text };
    }
  }

  return (
    <Screen t={t} title="Bills and payments" onBack={back}>
      {paymentState ? <Card t={t}>
        <View accessibilityLiveRegion="polite">
          <Text style={[accountStyles.sectionTitle, { color: paymentState.tone }]}>{paymentState.title}</Text>
          <Text style={{ color: t.muted, marginBottom: 6 }}>{paymentState.detail}</Text>
        </View>
        <Btn t={t} label="Refresh payment status" kind="ghost" onPress={() => { void refreshBilling(queryClient); }} />
      </Card> : null}

      <Card t={t} tone={openInvoice ? 'warm' : 'mint'}>
        <Text style={[accountStyles.label, { color: t.muted }]}>{b?.estimate ? 'Estimated balance' : 'Total amount due'}</Text>
        <Text style={[accountStyles.amount, { color: t.text }]}>
          {b?.estimate ? formatPkr(b.payablePkr) : payable == null ? bill.isPending ? 'Loading…' : 'Unavailable' : formatPkr(payable)}
        </Text>
        {b?.estimate ? <Text style={{ color: t.muted }}>Billing could not confirm the current balance. Refresh to check your invoices.</Text> : null}
        {openInvoice ? <>
          <Text style={{ color: t.text, fontWeight: '800', marginTop: 5 }}>{openInvoice.invoiceNumber}</Text>
          <BillLine t={t} label="Invoice balance" value={formatPkr(openInvoice.balanceDue)} />
          <BillLine t={t} label="Due date" value={formatDate(openInvoice.dueAt)} />
          {openInvoice.onboardingCustomerId ? <Text style={{ color: t.muted }}>Full first payment is required for activation.</Text> : null}
          {canPay ? <View style={{ marginTop: 12 }}>
            <Btn t={t} label={safepayDemo ? 'Pay with Safepay (Test Mode)' : 'Open Stripe test checkout'} loading={checkout.isPending}
              disabled={invoiceId === openInvoice.id && checkingPayment && checkoutReturn?.outcome !== 'cancelled'}
              onPress={() => checkout.mutate(openInvoice.id)} />
          </View> : capabilities.isError ? <View style={{ marginTop: 10 }}>
            <Text style={{ color: t.muted }}>Payment options could not be loaded. Please try again.</Text>
            <Btn t={t} kind="ghost" label="Retry payment options" onPress={() => { void capabilities.refetch(); }}/>
          </View> : !capabilities.isPending ? <Text style={{ color: t.muted, marginTop: 10 }}>Contact your WANCOM branch for payment options.</Text>
            : <Text style={{ color: t.muted, marginTop: 10 }}>Loading payment options…</Text>}
        </> : hasConfirmedBill && payable === 0 ? <Text style={{ color: t.muted }}>No open balance.</Text> : null}
      </Card>

      {b || credit.data ? <Card t={t}>
        <Text style={[accountStyles.sectionTitle, { color: t.text }]}>{b?.estimate ? 'Estimated charges' : openInvoice ? 'Invoice breakdown' : 'Charges and credit'}</Text>
        {b && (openInvoice || b.estimate) ? <>
          <BillLine t={t} label="Package charge" value={formatPkr(b.monthlyPkr)} />
          {b.discount ? <BillLine t={t} label={b.discount.name} value={`− ${formatPkr(b.discount.amountPkr)}`} /> : null}
          {(b.addOns ?? []).map((addon: any) => <BillLine key={addon.code} t={t} label={addon.name} value={formatPkr(addon.monthlyPkr)} />)}
          <BillLine t={t} label="Installation" value={formatPkr(b.installationFeePkr ?? openInvoice?.installationTotal ?? 0)} />
        </> : null}
        {credit.data || hasConfirmedBill ? <BillLine t={t} label="Available credit" value={formatPkr(credit.data?.creditBalance ?? b.creditBalance)} /> : null}
      </Card> : null}

      <Card t={t}>
        <Text style={[accountStyles.sectionTitle, { color: t.text }]}>Invoice history</Text>
        {(invoices.data?.items || []).map((inv: any) => (
          <View key={inv.id}>
          <BillLine key={inv.id} t={t} label={inv.invoiceNumber} value={inv.status === 'paid' ? 'Paid' : `${formatPkr(inv.balanceDue)} · ${inv.status}`} />
          <BillingDownload t={t} label="Download invoice PDF" path={'invoices/' + inv.id + '/document'}/>
          </View>
        ))}
        <BillingPages t={t} page={invoicePage} pages={invoices.data?.pages} onChange={setInvoicePage}/>
        {!invoices.data?.items?.length ? <Text style={{ color: t.muted }}>{invoices.isError ? 'Invoice history unavailable.' : invoices.isPending ? 'Loading invoices…' : 'No invoices yet.'}</Text> : null}
      </Card>

      <Card t={t}>
        <Text style={[accountStyles.sectionTitle, { color: t.text }]}>Payment history</Text>
        {(payments.data?.items || []).map((p: any) => (
          <View key={p.id} style={{ marginBottom: 8 }}>
            <Text style={{ color: t.text, fontWeight: '700' }}>{formatPkr(p.amount)} · {p.status}</Text>
            <Text style={{ color: t.muted }}>{p.paymentNumber} · {p.method === 'safepay_sandbox' ? 'Safepay (Test Mode)' : p.method}</Text>
            {p.status === 'succeeded' ? <BillingDownload t={t} label="Download receipt PDF" path={'payments/' + p.id + '/receipt'}/> : null}
          </View>
        ))}
        <BillingPages t={t} page={paymentPage} pages={payments.data?.pages} onChange={setPaymentPage}/>
        {!payments.data?.items?.length ? <Text style={{ color: t.muted }}>{payments.isError ? 'Payment history unavailable.' : payments.isPending ? 'Loading payments…' : 'No payments yet.'}</Text> : null}
      </Card>
    </Screen>
  );
}

function BillingPages({ t, page, pages, onChange }: { t: Theme; page: number; pages?: number; onChange: (page: number) => void }) {
  if (page === 1 && (!pages || pages <= 1)) return null;
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
    <Btn t={t} kind="ghost" label="Newer" disabled={page <= 1} onPress={() => onChange(page - 1)}/>
    <Text style={{ color: t.muted }}>Page {page}</Text>
    <Btn t={t} kind="ghost" label="Older" disabled={!pages || page >= pages} onPress={() => onChange(page + 1)}/>
  </View>;
}

export function ProfileScreen({ t }: { t: Theme }) {
  const back = useUi((s) => s.back);
  const { data: me } = useMe();
  const contact = [
    ['CNIC', me?.cnic],
    ['Phone', me?.phone],
    ['Email', me?.email],
    ['Address', me?.address],
  ];
  return (
    <Screen t={t} title="My profile" onBack={back}>
      <Card t={t} tone="mint" pad={20}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={[accountStyles.profileButton, { backgroundColor: t.card }]}>
            <Text style={{ color: t.accent, fontSize: 18, fontWeight: '900' }}>{(me?.fullName || 'W')[0].toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>{me?.fullName ?? 'WANCOM customer'}</Text>
            {me?.username ? <Text style={{ color: t.muted }}>{me.username}</Text> : null}
          </View>
        </View>
      </Card>
      <Card t={t}>
        <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>Contact details</Text>
        {contact.map(([label, value]) => <BillLine t={t} key={label} label={label} value={value ?? '—'} />)}
      </Card>
      <Card t={t}>
        <Text accessibilityRole="header" style={[accountStyles.sectionTitle, { color: t.text }]}>Connection</Text>
        <BillLine t={t} label="City" value={me?.city ?? '—'} />
        <BillLine t={t} label="Package" value={me?.package?.name ?? '—'} />
        <BillLine t={t} label="Status" value={statusLabel(me?.status)} />
        <Text style={{ color: t.muted, marginTop: 3 }}>{statusHint(me?.status)}</Text>
      </Card>
      <Btn t={t} label="Sign out" kind="danger" onPress={() => { void signOut().catch(() => {}); }} />
    </Screen>
  );
}
