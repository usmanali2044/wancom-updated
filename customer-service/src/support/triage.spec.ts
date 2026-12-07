import { applyVisitPolicy, fallback, parseDecision, replyLanguage, Turn } from './triage';
const ask = (content: string): Turn => ({ role: 'user', content });

test('structured model output recommends a visit but does not itself confirm assignment', () => {
  const decision = parseDecision(JSON.stringify({ category: 'Network Issue', action: 'Assign to Technician', reply: 'A fibre fault may need a visit. Would you like one?' }))!;
  expect(decision).toMatchObject({ category: 'network', source: 'model', visitRecommended: true });
  expect(applyVisitPolicy(decision, [ask('The cable is broken')]).visit).toBe(false);
});
test('billing cannot trigger dispatch even if the model requests it', () => {
  expect(parseDecision(JSON.stringify({ category: 'Billing/Pricing Issue', action: 'Assign to Technician', reply: 'Billing needs review.' }))).toMatchObject({ category: 'billing', visit: false });
});
test('invalid output is rejected and offline intake is explicitly labelled', () => {
  expect(parseDecision('plain text')).toBeNull();
  expect(fallback([ask('Bhai net slow hai')])).toMatchObject({ category: 'network', source: 'notice', visit: false, assisted: false });
  expect(fallback([ask('My internet fails')]).reply).toContain('WANCOM internet connection or bill');
});
test.each(['Please send a technician', 'Technician bhej dein'])('explicit customer visit consent: %s', (text) => {
  expect(applyVisitPolicy({ category: 'network', visit: true, assisted: true, reply: 'A visit may be needed.' }, [ask(text)]).visit).toBe(true);
});
test.each(['Do not send a technician', 'Technician nahi chahiye', 'Technician mat bhejna'])('declined consent: %s', (text) => {
  expect(applyVisitPolicy({ category: 'network', visit: true, assisted: true, reply: 'A visit may be needed.' }, [ask(text)]).visit).toBe(false);
});
test('yes requires a stored genuine model recommendation, not text in a system notice', () => {
  const d = { category: 'network' as const, visit: true, assisted: true, reply: 'Checking availability requires your confirmation.' };
  expect(applyVisitPolicy({ ...d, visit: false }, [{ role: 'assistant', source: 'model', visitRecommended: true, content: 'Would you like a visit?' }, ask('Yes please')]).visit).toBe(true);
  expect(applyVisitPolicy(d, [{ role: 'assistant', source: 'notice', content: 'Request a visit is available.' }, ask('Yes please')]).visit).toBe(false);
});
test('Roman Urdu function words select Roman Urdu even without hai', () => {
  expect(replyLanguage([{ role: 'user', content: 'Biryani ki recipe batao' }])).toBe('Roman Urdu');
  expect(replyLanguage([{ role: 'user', content: 'My internet is not working properly' }])).toBe('English');
});
test('ordinary model wording is preserved without a canned troubleshooting replacement', () => {
  const d = { category: 'network' as const, visit: false, assisted: true, reply: 'Which website gives that error?' };
  expect(applyVisitPolicy(d, [ask('Only one site fails')]).reply).toBe(d.reply);
});
