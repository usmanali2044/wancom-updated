import { confirmedFieldFault, deviceScopeAnswer, networkState } from './conversation-state';

import { Turn } from './triage';
const user = (content: string): Turn => ({ role: 'user', content });
const assistant = (content: string): Turn => ({ role: 'assistant', content });

describe('Changing symptoms and screenshot conversation regressions', () => {
  it.each([
    "No other devices don't work as well",
    "Now other devices don't work as well I turn off everything still the same issue",
    'Baqi devices bhi nahi chal rahe',
    'Other devices do not work either',
    'All devices are not working',
  ])('overrides an earlier single-device diagnosis: %s', (text) => {
    expect(networkState([user('Only my device fails; other devices work'), user(text)]).deviceScope).toBe('multiple');
  });
  it('does not misread not on every device as an all-device outage', () => {
    expect(networkState([user('No the problem is not on every device only on my device')]).deviceScope).toBe('single');
  });
  it('does not trust invented device facts in previous assistant replies', () => {
    expect(networkState([user('My internet is not working properly'), assistant('Since other devices work, reconnect Wi-Fi')]).deviceScope).toBe('unknown');
  });
  it('updates normal lights when a later red-light report arrives', () => {
    expect(networkState([user('Router lights are normal'), user('Now RED LIGHT SHOWING ON ROUTER')]).light).toBe('red');
  });
  it('records that a suggested reconnect failed without generating an answer itself', () => {
    expect(networkState([user('Only on my device'), assistant('Reconnect Wi-Fi'), user('No it is not working')]).reconnectTried).toBe(true);
  });
  it('records the WC-000029 reconnect failure said in Roman Urdu', () => {
    const state = networkState([
      user('Only on one device'),
      assistant('Please disconnect that device from the router and wait 30 seconds, then reconnect it.'),
      user('Mene kiya hai lakin abhi nahi horaha'),
    ]);
    expect(state.deviceScope).toBe('single');
    expect(state.reconnectTried).toBe(true);
    expect(state.vpnTried).toBe(false);
  });
  it('reads every-device and slow-on-all reports as more than one device', () => {
    expect(networkState([user('The internet is down on every device')]).deviceScope).toBe('multiple');
    expect(networkState([user('My internet is very slow on all devices')]).deviceScope).toBe('multiple');
  });
  it('records that the customer turned the router off', () => {
    expect(networkState([user('All devices are not working'), user('I turned the router off and it is still not working')]).restarted).toBe(true);
  });
  it('records a failed router power cycle from the advice that was just given', () => {
    expect(networkState([
      user('All devices are not working'),
      assistant('Turn the router off for 30 seconds, then turn it on.'),
      user('Still not working'),
    ]).restarted).toBe(true);
  });
});

describe('WC-000030 and the automatic visit threshold', () => {
  it.each([
    ['Happening on all devices', 'multiple'],
    ["It's happening on all devices", 'multiple'],
    ['Yes happening only on once', 'single'],
  ])('understands the device scope in %s', (text, expected) => {
    expect(deviceScopeAnswer(text)).toBe(expected);
  });

  it.each([
    ['All devices are down', 'I restarted the router and still have no internet', 'outage'],
    ['Sab devices par net band hai', 'Router restart kar liya phir bhi nahi chal raha', 'outage'],
    ['Only my phone fails', 'I restarted the router and still have no internet', undefined],
    ['All devices are down', "I haven't restarted the router, still no internet", undefined],
    ['All devices are down', 'Should I restart the router?', undefined],
    ['My internet is down', 'Maybe my fibre cable is broken', undefined],
    ['My internet is down', 'Meri fibre cable ki taar shayad kat gai hai', undefined],
    ['My internet is down', 'Fibre ki taar kat gai hai', 'line'],
    ['My internet is down', 'Fibre ki taar nahi kati', undefined],
    ['My internet is down', 'The fibre cable was not cut', undefined],
    ['Happening on all devices', 'The LOS light is still red', 'outage'],
    ['Happening on all devices', 'The LOS light is red', undefined],
    ['Only one website fails on all devices', 'I restarted my router and it is still not working', undefined],
    ['Technician mat bhejna', 'Meri fiber cable toot gayi hai', undefined],
  ])('uses reported evidence from %s / %s', (first, second, expected) => {
    expect(confirmedFieldFault([user(first!), user(second!)])).toBe(expected);
  });
});
