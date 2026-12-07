import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from './lib/api';
import { useUi } from './store/ui';
import { Theme } from './theme';
import { BrandMark, Btn, Card, Field, Screen } from './ui';

type InvoiceSnapshot = {
  invoiceNumber: string; billingMonth: string | null; dueAt: string; status: string;
  totalPkr: number; paidPkr: number; balancePkr: number;
  items: { label: string; amountPkr: number }[];
  moreItems: boolean;
  recentPayments: { amountPkr: number; receivedAt: string | null }[];
};

type Turn = { role: 'user' | 'assistant'; content: string; staff?: boolean; source?: 'model' | 'notice'; invoice?: InvoiceSnapshot; billingAction?: 'pay_bill' };
type Ticket = {
  id: number; number: string; subject: string; category: 'network' | 'billing' | 'general';
  paymentRequired?: boolean; aiStatus?: 'available' | 'unavailable' | 'unverified' | 'unknown'; visitRecommended?: boolean; state: string; rating?: number; fieldUnavailable?: boolean; jobNumber?: string; messages?: Turn[];
  queueReason?: string; technician?: { name: string; employeeCode: string }; scheduledAt?: string;
};
const endpoint = '/api/customer/me/support';
const categories = { network: 'Network issue', billing: 'Billing and pricing', general: 'General service query' };
const states: Record<string, string> = {
  queued: 'Waiting for technician', blocked: 'Visit blocked', awaiting_approval: 'Awaiting manager review', open: 'Open', awaiting_assignment: 'Waiting for technician', scheduled: 'Technician assigned',
  in_progress: 'Visit in progress', completed: 'Field work completed', resolved: 'Resolved',
};

function TicketState({ t, ticket }: { t: Theme; ticket: Ticket }) {
  return <View style={[styles.badge, { backgroundColor: ticket.state === 'awaiting_assignment' ? t.warm : t.soft }]}>
    <Text style={{ color: ticket.state === 'awaiting_assignment' ? t.warning : t.accent, fontSize: 12, fontWeight: '800' }}>
      {ticket.fieldUnavailable ? 'Visit status unavailable' : states[ticket.state] || ticket.state}
    </Text>
  </View>;
}

const invoiceMoney = new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' });
const invoiceDate = new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' });
const invoiceStatus: Record<string, string> = { issued: 'Unpaid', paid: 'Paid', partial: 'Partially paid', overdue: 'Overdue' };

function InvoiceBreakdown({ t, invoice, openBilling }: { t: Theme; invoice: InvoiceSnapshot; openBilling: () => void }) {
  return <Card t={t}>
    <Text accessibilityRole="header" style={[styles.heading, { color: t.text }]}>Invoice details at time of reply</Text>
    <Text style={{ color: t.text, fontWeight: '800' }}>
      Bill status: {invoiceStatus[invoice.status] || invoice.status}
    </Text>
    <Text style={{ color: t.muted }}>
      {[invoice.invoiceNumber, invoice.billingMonth].filter(Boolean).join(' · ')}
    </Text>
    <Text style={{ color: t.muted }}>Due {invoiceDate.format(new Date(invoice.dueAt))}</Text>
    {invoice.items.map((item, index) => <View key={index} style={styles.row}>
      <Text style={{ color: t.text, flex: 1 }}>{item.label}</Text>
      <Text style={{ color: t.text }}>{invoiceMoney.format(item.amountPkr)}</Text>
    </View>)}
    {invoice.moreItems && <Text style={{ color: t.muted }}>See the full breakdown in Bills & payments.</Text>}
    <Text style={{ color: t.text }}>Invoice total {invoiceMoney.format(invoice.totalPkr)}</Text>
    <Text style={{ color: t.text }}>Paid {invoiceMoney.format(invoice.paidPkr)}</Text>
    <Text style={{ color: t.text, fontWeight: '800' }}>Balance {invoiceMoney.format(invoice.balancePkr)}</Text>
    {invoice.recentPayments.map((payment, index) => <Text key={index} style={{ color: t.muted }}>
      Verified payment {invoiceMoney.format(payment.amountPkr)}{payment.receivedAt ? ' · ' + invoiceDate.format(new Date(payment.receivedAt)) : ''}
    </Text>)}
    <Btn t={t} kind="ghost" label="Open Bills & payments" onPress={openBilling}/>
  </Card>;
}

export function SupportScreen({ t }: { t: Theme }) {
  const go = useUi((s) => s.go);
  const client = useQueryClient();
  const [selection, setSelection] = useState<number | 'new' | null>(null);
  const [text, setText] = useState('');
  const [rating, setRating] = useState<number | undefined>();
  const [closing, setClosing] = useState(false);
  const pendingKey = useRef<{ text: string; key: string } | null>(null);
  const detail = typeof selection === 'number';
  const tickets = useQuery({ queryKey: ['support-tickets'], queryFn: async () => (await api.get<Ticket[]>(endpoint)).data, enabled: selection === null });
  const activeTicket = tickets.data?.find((item) => item.state !== 'resolved');
  const ticket = useQuery({
    queryKey: ['support-ticket', selection], enabled: detail, refetchInterval: detail ? 8000 : false,
    queryFn: async () => (await api.get<Ticket>(endpoint + '/' + selection)).data,
  });
  const request = useMutation({
    mutationFn: async ({ suffix, data }: { suffix: string; data: object }) =>
      (await api.post<Ticket>(endpoint + suffix, data)).data,
    onError: () => { void client.invalidateQueries({ queryKey: ['support-tickets'] }); },
    onSuccess: (changed) => {
      client.setQueryData(['support-ticket', changed.id], changed);
      void client.invalidateQueries({ queryKey: ['support-tickets'] });
      setSelection(changed.id);
      setText('');
      setClosing(false);
      pendingKey.current = null;
    },
  });
  const errorData = isAxiosError<{ message?: string; activeTicketId?: number }>(request.error) ? request.error.response?.data : undefined;
  const blockedTicketId = typeof errorData?.activeTicketId === 'number' ? errorData.activeTicketId : undefined;
  const requestError = typeof errorData?.message === 'string' ? errorData.message : 'Could not update the ticket. Please try again.';
  function open(value: number | 'new' | null) {
    setText('');
    setRating(undefined);
    setClosing(false);
    setSelection(value);
    request.reset();
    pendingKey.current = null;
  }
  function send() {
    if (request.isPending || text.trim().length === 0) return;
    Keyboard.dismiss();
    if (pendingKey.current?.text !== text) pendingKey.current = { text, key: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) };
    request.mutate({ suffix: detail ? '/' + selection + '/messages' : '', data: { text: text.trim(), key: pendingKey.current.key } });
  }

  if (selection === null) return <Screen t={t} title="Support">
    <Card t={t} tone="mint" pad={20}>
      <View style={styles.intro}><BrandMark size={38}/><Text style={{ color: t.accent, fontSize: 12, fontWeight: '900' }}>WANCOM SUPPORT</Text></View>
      <Text accessibilityRole="header" style={[styles.hero, { color: t.text }]}>How can we help?</Text>
      <Text style={{ color: t.muted, lineHeight: 21 }}>Describe the issue in English or Roman Urdu. You can follow the ticket here and request a visit for network issues.</Text>
      {activeTicket ? <>
        <Text style={{ color: t.muted }}>Resolve {activeTicket.number} before starting another ticket.</Text>
        <Btn t={t} label="Continue open ticket" onPress={() => open(activeTicket.id)}/>
      </> : tickets.isSuccess ? <Btn t={t} label="Start support chat" onPress={() => open('new')}/> : null}
    </Card>
    <Text accessibilityRole="header" style={[styles.heading, { color: t.text, marginBottom: 10 }]}>Your tickets</Text>
    {tickets.isPending ? <Text style={{ color: t.muted }}>Loading tickets…</Text> : tickets.isError ?
      <Btn t={t} kind="ghost" label="Retry ticket list" onPress={() => { void tickets.refetch(); }}/> :
      tickets.data?.length === 0 ? <Card t={t}><Text style={{ color: t.muted }}>No support tickets yet.</Text></Card> : null}
    {tickets.data?.map((row) => <Pressable key={row.id} accessibilityRole="button" onPress={() => open(row.id)}>
      <Card t={t}><View style={styles.row}><Text style={{ color: t.accent, fontWeight: '800' }}>{row.number}</Text><TicketState t={t} ticket={row}/></View>
        <Text style={{ color: t.text, fontWeight: '800' }} numberOfLines={2}>{row.subject}</Text>
        <Text style={{ color: t.muted }}>{categories[row.category]}</Text></Card>
    </Pressable>)}
    <Btn t={t} kind="ghost" label="Share service feedback" onPress={() => go('feedback')}/>
  </Screen>;

  const row = ticket.data;
  const assigned = !!row && ['scheduled', 'in_progress', 'blocked', 'awaiting_approval'].includes(row.state);
  const editable = !assigned && (!detail || Boolean(row && row.state !== 'resolved'));
  return <Screen t={t} title={row?.number || 'Support chat'} form onBack={() => open(null)}>
    {detail && ticket.isPending ? <Text style={{ color: t.muted }}>Opening ticket…</Text> : null}
    {detail && ticket.isError && !row ? <Btn t={t} kind="ghost" label="Retry ticket" onPress={() => { void ticket.refetch(); }}/> : null}
    {row ? <Card t={t} tone="mint">
      <View style={styles.row}><Text style={[styles.heading, { color: t.text }]}>{categories[row.category]}</Text><TicketState t={t} ticket={row}/></View>
      {row.jobNumber ? <Text style={{ color: t.muted }}>Visit reference {row.jobNumber}</Text> : null}
      {row.state === 'awaiting_assignment' && !row.fieldUnavailable ? <Text style={{ color: t.muted }}>Your visit request is saved. Assignment status will update here.</Text> : null}
      {row.queueReason && <Text style={{ color: t.muted }}>{row.queueReason}</Text>}
      {row.technician && <Text style={{ color: t.text }}>Assigned technician: {row.technician.name} · {row.technician.employeeCode}</Text>}
      {row.rating ? <Text style={{ color: t.muted }}>Support rating {row.rating}/5</Text> : null}
    </Card> : !detail ? <Card t={t} tone="mint">
      <Text style={[styles.heading, { color: t.text }]}>Tell us what’s happening</Text>
      <Text style={{ color: t.muted }}>Ask about WANCOM internet or billing. Leave out passwords and identity numbers.</Text>
    </Card> : null}
    {row?.messages?.map((message, index) => <View key={index}>
      <View style={[styles.bubble, { alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start', backgroundColor: message.role === 'user' ? t.soft : t.card, borderColor: t.border }]}>
      <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>{message.role === 'user' ? 'You' : message.staff ? 'WANCOM staff' : message.source === 'model' ? 'WANCOM AI support' : message.source === 'notice' ? 'WANCOM service notice' : 'WANCOM support'}</Text>
      <Text style={{ color: t.text, fontSize: 15, lineHeight: 21 }}>{message.content}</Text>
      </View>
      {message.billingAction === 'pay_bill' && <Btn t={t} label="Pay Bill" onPress={() => go('bill')}/>}
      {message.invoice && <InvoiceBreakdown t={t} invoice={message.invoice} openBilling={() => go('bill')}/>}
    </View>)}
    {request.isError && <>
      <Text accessibilityLiveRegion="polite" style={{ color: t.danger, marginBottom: 10 }}>{requestError}</Text>
      {blockedTicketId && <Btn t={t} kind="ghost" label="Continue open ticket" onPress={() => open(blockedTicketId)}/>}
    </>}
    {editable && !closing && (detail || !blockedTicketId) ? <Card t={t}>
      <Field t={t} value={text} onChange={setText} placeholder="Your message" multiline maxLength={1500}/>
      <Btn t={t} label={detail ? 'Send message' : 'Send and create ticket'} disabled={!text.trim()} loading={request.isPending} onPress={send}/>
    </Card> : null}
    {!row?.paymentRequired && (row?.category === 'network' || row?.category === 'general' && ['unavailable', 'unverified'].includes(row.aiStatus || '')) && ['open', 'awaiting_assignment', 'queued'].includes(row.state) && !closing && !row.fieldUnavailable ?
      <Btn t={t} kind="ghost" label={row.state === 'open' ? 'Request a network visit' : 'Check technician availability'} disabled={request.isPending}
        onPress={() => request.mutate({ suffix: '/' + row.id + '/visit', data: { networkIssue: true } })}/> : null}
    {row?.category === 'network' && row.state === 'completed' && <Card t={t}><Text style={{ color: t.text, fontWeight: '800' }}>Still having the same issue?</Text><Field t={t} value={text} onChange={setText} placeholder="Describe what is still wrong" multiline maxLength={1500}/><Btn t={t} label="Report issue still unresolved" kind="ghost" disabled={request.isPending || text.trim().length < 5} onPress={() => request.mutate({ suffix: '/' + row.id + '/reopen', data: { reason: text.trim() } })}/></Card>}
    {row && ['open', 'completed'].includes(row.state) ? <View style={{ marginTop: 9 }}>
      {closing ? <Card t={t}>
        <Text style={[styles.heading, { color: t.text }]}>How was the support?</Text>
        <Text style={{ color: t.muted }}>Rate from 1 to 5, or close the ticket without a rating.</Text>
        <View style={styles.row}>{[1, 2, 3, 4, 5].map((value) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={value + ' out of 5'}
          accessibilityState={{ selected: rating === value }} onPress={() => setRating(value)}
          style={[styles.rating, { backgroundColor: rating === value ? t.action : t.soft }]}>
          <Text style={{ color: rating === value ? t.onAction : t.accent, fontWeight: '800' }}>{value}</Text></Pressable>)}</View>
        <Btn t={t} label="Close ticket" loading={request.isPending} onPress={() => request.mutate({ suffix: '/' + row.id + '/resolve', data: { rating } })}/>
        <Btn t={t} label="Keep ticket open" kind="ghost" onPress={() => setClosing(false)}/>
      </Card> : <Btn t={t} label="My issue is resolved" kind="ghost" disabled={request.isPending} onPress={() => setClosing(true)}/>}
    </View> : null}
  </Screen>;
}

const styles = StyleSheet.create({
  intro: { flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: 6 },
  hero: { fontSize: 29, fontWeight: '900', letterSpacing: -.75 },
  heading: { fontSize: 18, fontWeight: '800', flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 7 },
  badge: { alignSelf: 'flex-start', borderRadius: 24, paddingHorizontal: 9, paddingVertical: 5 },
  bubble: { maxWidth: '90%', borderWidth: 1, borderRadius: 12, padding: 12, gap: 4, marginBottom: 10 },
  rating: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
});
