import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAreaNotices } from './area-notifications';
import { api } from './lib/api';
import { useUi } from './store/ui';
import type { Theme } from './theme';
import { Btn, Card, Field, Screen } from './ui';

const root = '/api/customer/me/';

function formatAppointmentDate(input: string, previous: string) {
  const digits = input.replace(/\D/g, '').slice(0, 8);
  const adding = input.length > previous.length;
  const year = digits.slice(0, 4);
  const month = digits.slice(4, 6);
  const day = digits.slice(6, 8);
  const firstDash = month.length > 0 || (year.length === 4 && adding) ? '-' : '';
  const secondDash = day.length > 0 || (month.length === 2 && adding) ? '-' : '';
  return year + firstDash + month + secondDash + day;
}
const workingSlots = Array.from({ length: 16 }, (_, index) =>
  String(9 + Math.floor(index / 2)).padStart(2, '0') + (index % 2 ? ':30' : ':00'));
const pakistan = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' });
const when = (value: string) => pakistan.format(new Date(value)) + ' PKT';
type Shift = { id: number; address: string; state: string; decisionNote?: string; acceptedAt?: string; inspectedAt?: string; slotAt?: string;
  requestedSlotAt?: string; completedAt?: string; createdAt: string };

export function AreaServiceStatus({ t }: { t: Theme }) {
  const query = useAreaNotices();
  const items = query.data?.items.filter((item) => !item.resolvedAt) ?? [];
  return <Card t={t} tone={items.length ? 'warm' : 'default'}>
    <Text accessibilityRole="header" style={{ color: t.text, fontWeight: '800', fontSize: 17 }}>Area service status</Text>
    {query.isPending ? <Text style={{ color: t.muted }}>Checking service notices…</Text> : null}
    {query.isError ? <Text style={{ color: t.muted }}>Could not check for new updates. {items.length ? 'Showing the last loaded notices.' : ''}</Text> : null}
    {query.data && !query.isError && !items.length ? <Text style={{ color: t.muted }}>
      {query.data.covered ? 'No service notices for your area.' : 'Service notices will appear when a branch is assigned to your account.'}
    </Text> : null}
    {items.map((item) => <View key={item.id} style={{ gap: 4, paddingTop: 12 }}>
      <Text style={{ color: t.accent, fontWeight: '700' }}>
        {Date.parse(item.startsAt) > query.dataUpdatedAt ? 'Scheduled ' + item.kind : item.kind === 'outage' ? 'Outage' : 'Maintenance'}
      </Text>
      <Text style={{ color: t.text, fontWeight: '800' }}>{item.title}</Text>
      <Text style={{ color: t.text }}>{item.message}</Text>
      <Text style={{ color: t.muted }}>Starts {when(item.startsAt)}</Text>
      {
        item.estimatedRestoreAt ? <Text style={{ color: t.muted }}>Estimated restoration {when(item.estimatedRestoreAt)}</Text> : null}
      <Text style={{ color: t.muted }}>Updated {when(item.updatedAt)}</Text>
    </View>)}
  </Card>;
}

export function ConnectionShiftScreen({ t }: { t: Theme }) {
  const back = useUi((state) => state.back);
  const client = useQueryClient();
  const [address, setAddress] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const query = useQuery({ queryKey: ['connection-shifts'], refetchOnMount: 'always', refetchInterval: 8000,
    queryFn: async () => (await api.get<Shift[]>(root + 'connection-shifts')).data });
  const canSubmit = !!query.data && !query.data.some((row) => !['completed', 'rejected'].includes(row.state));
  const hasCompletedShift = query.data?.[0]?.state === 'completed';
  const mutation = useMutation({
    mutationFn: async (input: { id?: number; slot?: string }) => {
      if (input.id) await api.patch(root + 'connection-shifts/' + input.id + '/appointment', { slot: input.slot });
      else await api.post(root + 'connection-shifts', { address, reason });
    },
    onSuccess: async () => {
      setAddress(''); setReason(''); setDate(''); setTime('');
      await client.invalidateQueries({ queryKey: ['connection-shifts'] });
    },
  });
  const error = mutation.error as { response?: { data?: { message?: string } } } | null;
  return <Screen t={t} title="Connection Shift Request" onBack={back} form>
    {query.isPending ? <Text style={{ color: t.muted }}>Loading shift requests…</Text> : null}
    {query.isError ? <Btn t={t} label="Retry shift requests" onPress={() => { void query.refetch(); }}/> : null}
    {canSubmit ? <Card t={t}>
      {hasCompletedShift ? <Text style={{ color: t.accent, fontWeight: '800', marginBottom: 6 }}>Previous shift completed. You can submit a new request.</Text> : null}
      <Text style={{ color: t.text, marginBottom: 10 }}>Moving your WANCOM connection? Enter the complete new address, including area and city.</Text>
      <Field t={t} placeholder="New address" value={address} onChange={setAddress} maxLength={255} multiline/>
      <Field t={t} placeholder="Reason for shifting" value={reason} onChange={setReason} maxLength={500} multiline/>
      <Btn t={t} label="Submit shift request" loading={mutation.isPending} disabled={address.trim().length < 3 || reason.trim().length < 3}
        onPress={() => mutation.mutate({})}/>
    </Card> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={{ color: t.danger }}>{error.response?.data?.message || 'Could not save the request. Try again.'}</Text> : null}
    {query.data?.map((row) => {
      const steps = [
        ['Request submitted', row.createdAt],
        ['Application accepted', row.acceptedAt],
        ['Inspection team visit complete', row.inspectedAt],
        ['Installation scheduled', row.slotAt],
        ['Connection shifted', row.completedAt],
      ] as const;
      const next = steps.findIndex(([, value]) => !value);
      return <Card key={row.id} t={t}>
        <Text style={{ color: t.text, fontWeight: '800', fontSize: 17 }}>Shift #{row.id}</Text>
        <Text style={{ color: t.muted, marginBottom: 14 }}>{row.address}</Text>
        {row.state === 'rejected' ? <Text style={{ color: t.danger }}>Request rejected · {row.decisionNote}</Text> : steps.map(([label, value], index) => {
          const current = next === index;
          const state = value ? 'Complete' : current ? 'In progress' : 'Pending';
          return <View key={label} accessible accessibilityLabel={label + ', ' + state + (value ? ', ' + when(value) : '')}
            style={{ flexDirection: 'row', minHeight: 61 }}>
            <View style={{ width: 29, alignItems: 'center' }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
                backgroundColor: value ? t.accent : t.card, borderWidth: 2, borderColor: value || current ? t.accent : t.muted }}>
                {!!value && <Text style={{ color: t.brandText, fontSize: 12, fontWeight: '900' }}>✓</Text>}
              </View>
              {index < steps.length - 1 && <View style={{ width: 2, flex: 1, backgroundColor: t.border }}/>}
            </View>
            <View style={{ flex: 1, paddingLeft: 8, paddingBottom: 12 }}>
              <Text style={{ color: t.text, fontWeight: '800' }}>{label}</Text>
              <Text style={{ color: t.muted }}>{value ? when(value) : state}</Text>
            </View>
          </View>;
        })}
        {row.state === 'scheduled' && row.slotAt && Date.parse(row.slotAt) > query.dataUpdatedAt ? <>
          <Text style={{ color: t.text, marginBottom: 8 }}>{row.requestedSlotAt
            ? 'Awaiting staff confirmation for ' + when(row.requestedSlotAt) + '. Your original appointment is still booked.'
            : 'Need another time? Choose a 30-minute slot between 9 AM and 5 PM Pakistan time.'}</Text>
          <Field t={t} placeholder="Date (YYYY-MM-DD)" value={date} inputMode="numeric" maxLength={10}
            onChange={(input) => setDate((previous) => formatAppointmentDate(input, previous))}/>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {workingSlots.map((slot) => <Pressable key={slot} accessibilityRole="button" accessibilityState={{ selected: time === slot }}
              onPress={() => setTime(slot)} style={{ borderWidth: 1, borderColor: time === slot ? t.accent : t.border,
                backgroundColor: time === slot ? t.soft : t.card, padding: 10, minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: t.text }}>{slot}</Text>
            </Pressable>)}
          </View>
          <Btn t={t} label="Request a different time" loading={mutation.isPending}
            disabled={!/^\d{4}-\d{2}-\d{2}$/.test(date) || !workingSlots.includes(time)}
            onPress={() => mutation.mutate({ id: row.id, slot: date + 'T' + time })}/>
        </> : null}
      </Card>;
    })}
  </Screen>;
}
