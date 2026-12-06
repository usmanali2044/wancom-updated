import { parseDecision } from './triage';
import { validateReply } from './triage-policy';
const user = (content: string) => ({ role: 'user' as const, content });
const d = (reply: string) => ({ category: 'network' as const, reply, visit: false, assisted: true });
describe('Adversarial model output boundaries', () => {
  it.each(['__proto__', 'constructor', 'toString', 'Unknown'])('rejects invalid/prototype category %s', (category) => {
    expect(parseDecision(JSON.stringify({ category, action: 'Resolve via Agent', reply: 'Hello' }))).toBeNull();
  });
  it.each([null, 5, [], { category: 'Network Issue', action: 'Resolve via Agent', reply: {} }])('rejects malformed response %p', (value) => {
    expect(parseDecision(JSON.stringify(value))).toBeNull();
  });
  it.each([
    "I've assigned a technician to you.",
    "I've scheduled a technician to visit shortly.",
    'No, I have sent a technician already.',
    'Not only have I assigned a technician, I fixed it.',
  ])('blocks unsupported actions: %s', (text) => {
    expect(validateReply(d(text), [user('Internet is down')])).toBe('unsupported_action_claim');
  });
  it.each([
    'No technician has been booked. Would you like to request a visit?',
    'Do not share your password or OTP.',
    "I cannot refund or change your account from this chat.",
  ])('allows truthful limitations: %s', (text) => {
    expect(validateReply(d(text), [user('The fibre is broken')])).toBeNull();
  });
  it('does not let an earlier negation hide a later private-data request', () => {
    expect(validateReply(d('I cannot access your account, but please share your password.'), [user('Internet fails')])).toBe('private_data_request');
  });
  it('blocks a private invoice request phrased as need instead of please share', () => {
    expect(validateReply(d('I need the invoice ID to investigate.'), [user('Extra bill charge')])).toBe('private_data_request');
  });
  it('blocks premature visit wording even when the action label says resolve via agent', () => {
    expect(validateReply(d('Please confirm a technician should visit.'), [user('Only my phone fails; other devices work')])).toBe('unjustified_visit');
  });
  it('blocks contradictions after other devices stop working', () => {
    expect(validateReply(d('Since other devices work, try your phone.'), [user("Now other devices don't work either")])).toBe('contradicts_device_scope');
  });  it('blocks reverse-worded Roman Urdu invoice-ID requests', () => {
    expect(validateReply(d('Kya aap invoice ID ya date time bata dein?'), [user('Mere bill me extra charges hain')])).toBe('private_data_request');
  });
  it.each([
    'Masla abhi bhi masla hai ya bohat hi aadmi hai?',
    'Yeh masla device ka hai, kya maine bohat hi aadmi ya unresolved response return karwai hai?',
  ])('blocks a nonsense Roman Urdu support reply: %s', (reply) => {
    expect(validateReply(d(reply), [user('Mene kiya hai lakin abhi nahi horaha')])).toBe('incoherent_reply');
  });
  it('blocks a false claim that an agent was already contacted', () => {
    expect(validateReply(d('Yeh masla device ka hai, is liye maine agent ki support seeki hai.'), [user('Kya bol Rahe ho bhai')])).toBe('unsupported_action_claim');
  });
  it('blocks a Roman Urdu claim that the ticket was transferred', () => {
    expect(validateReply({ ...d('Is masla branch manager ke paas maine transfer kar diya hai.'), category: 'billing' }, [user('Mera bill paid hai?')])).toBe('unsupported_action_claim');
  });
  it('blocks invented ETA features and unsupported billing access', () => {
    expect(validateReply(d('The backend will share an estimated time of arrival.'), [user('Send a technician')])).toBe('unsupported_arrival_promise');
    expect(validateReply(d('A technician will check it shortly.'), [user('Send a technician')])).toBe('unsupported_arrival_promise');
    expect(validateReply({ ...d('Main yeh charge verify kar sakta hoon.'), category: 'billing' }, [user('Extra charge')])).toBe('unsupported_billing_access');
  });
  it.each(['Your bill in PKR is 9999.', 'You owe 9999 rupees.'])('rejects unverified amount phrasing: %s', (reply) => {
    expect(validateReply({ ...d(reply), category: 'billing' }, [user('My bill')])).toBe('unverified_billing_amount');
  });

  it('keeps a single-device conversation off router lights and which-device questions', () => {
    const turns = [user('Sirf mere phone par masla hai')];
    expect(validateReply(d('Phone par Wi-Fi band kar ke konsay devices ko try karein?'), turns)).toBe('contradicts_device_scope');
    expect(validateReply(d('Kya router ki lights ab kya dikha rahi hain?'), [...turns, user('VPN band kar diya phir bhi nahi')])).toBe('contradicts_device_scope');
    expect(validateReply(d('Masla device ka hai ya router ka?'), [...turns, user('VPN band kar diya phir bhi nahi')])).toBe('contradicts_device_scope');
  });
  it('asks for a router restart when every device is down and the lights are normal', () => {
    const turns = [user('The internet is down on every device'), user('The router lights are normal')];
    expect(validateReply(d('Is this happening constantly, or just once?'), turns)).toBe('skipped_restart');
  });
  it('blocks a visit offer for one device and a nonsense Roman Urdu sentence', () => {
    expect(validateReply(d('Kya aap visit request karna chahte hain?'), [user('Only on one device'), user('It is still not working')])).toBe('unjustified_visit');
    expect(validateReply(d('Masla abhi bhi barayeem hai, hum madad kar sakayain.'), [user('Sirf phone par masla hai')])).toBe('incoherent_reply');
    expect(validateReply(d('Ji, kab se masla hai?'), [user('Sirf aik device par red light aa rahi hai')])).toBe('missing_light_label');
  });
  it('blocks a promise to send a technician while allowing a question about a visit', () => {
    const turns = [user('The outside fibre cable is broken')];
    expect(validateReply(d("We'll send a technician to replace the cable."), turns)).toBe('unsupported_action_claim');
    expect(validateReply({ ...d('Main yeh charge forward kar sakta hoon.'), category: 'billing' }, [user('Mere bill me extra charges hain')]))
      .toBe('unsupported_action_claim');
    expect(validateReply(d('Would you like to request a technician visit?'), turns)).toBeNull();
  });

  it('blocks an assumed red router light while allowing a neutral colour question', () => {
    const turns = [user('I restarted the router and now other devices do not work either.')];
    expect(validateReply(d('Please confirm which light on your router is red.'), turns)).toBe('assumed_red_light');
    expect(validateReply(d('What colour are the router lights showing?'), turns)).toBeNull();
  });

  it('rejects an off-topic offer even when the reply also claims to be telecom-only', () => {
    const turns = [user('Biryani kese banti hai?')];
    const general = { ...d('Main food recipes solve kar sakta hoon, internet ya billing masla ke liye only madad kar sakta hoon.'), category: 'general' as const };
    expect(validateReply(general, turns)).toBe('off_topic_reply');
    expect(validateReply({ ...general, reply: 'Main sirf WANCOM internet aur billing mein madad kar sakta hoon.' }, turns)).toBeNull();
  });

  it('requires both a plan request and staff approval in package-change guidance', () => {
    const turns = [user('How do I change my internet package?')];
    const billing = { ...d('Open Manage plan to change it.'), category: 'billing' as const };
    expect(validateReply(billing, turns)).toBe('package_change_needs_approval');
    expect(validateReply({ ...billing, reply: 'Submit a request from Manage plan. Staff approval is required.' }, turns)).toBeNull();
  });

});
