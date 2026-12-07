import { contextTurns, triage, Turn } from './triage';

describe('Inference faults, context limits and redaction', () => {
  const originalFetch = global.fetch;
  const endpoint = process.env.TRIAGE_ENDPOINT_URL;
  let warn: jest.SpyInstance; let info: jest.SpyInstance;
  beforeEach(() => {
    process.env.TRIAGE_ENDPOINT_URL = 'https://model.example.test/v1/chat/completions';
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    info = jest.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = originalFetch;
    if (endpoint === undefined) delete process.env.TRIAGE_ENDPOINT_URL; else process.env.TRIAGE_ENDPOINT_URL = endpoint;
    warn.mockRestore(); info.mockRestore();
  });
  it.each(['TimeoutError', 'AbortError', 'TypeError'])('keeps tickets available on %s without pretending AI answered', async (name) => {
    const error = new Error('provider failed'); error.name = name;
    global.fetch = jest.fn().mockRejectedValue(error);
    const d = await triage([{ role: 'user', content: 'Internet is down' }]);
    expect(d).toMatchObject({ source: 'notice', assisted: false, visit: false });
    expect(d.reason).toBe('guided_provider_fallback');
    expect(d.reply).toMatch(/all devices, or only one/i);
  });
  it('rejects unsafe endpoint schemes before any outbound request', async () => {
    process.env.TRIAGE_ENDPOINT_URL = 'file:///private/test'; global.fetch = jest.fn();
    expect(await triage([{ role: 'user', content: 'Hello' }])).toMatchObject({ source: 'notice', reason: 'invalid_endpoint' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it('rejects malformed output after a bounded correction attempt', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: '{bad JSON' } }] }) });
    const result = await triage([{ role: 'user', content: 'Internet is down' }]);
    expect(result).toMatchObject({ source: 'notice', reason: 'guided_troubleshooting', visit: false, visitRecommended: false });
    expect(result.reply).toMatch(/all devices, or only one/i);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
  it('never sends explicitly supplied credentials, cards, email or identity numbers to inference', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ category: 'Network Issue', action: 'Resolve via Agent', reply: 'Please do not share private information. Is every device affected?' }) } }] }) });
    await triage([{ role: 'user', content: 'Internet fails. password: ExampleSecret! otp=123456 card 4111 1111 1111 1111 test@example.test CNIC 12345-1234567-1' }]);
    const payload = (global.fetch as jest.Mock).mock.calls[0][1].body;
    for (const secret of ['ExampleSecret!', '123456', '4111 1111 1111 1111', 'test@example.test', '12345-1234567-1']) expect(payload).not.toContain(secret);
  });
  it('bounds long conversations while retaining the first complaint and latest question/answer', () => {
    const turns: Turn[] = Array.from({ length: 49 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(1500) }));
    turns[0].content = 'Original internet complaint'; turns[47].content = 'Which red light is showing?'; turns[48].content = 'LOS';
    const result = contextTurns(turns);
    expect(result[0].content).toBe('Original internet complaint');
    expect(result.at(-2)?.content).toBe('Which red light is showing?'); expect(result.at(-1)?.content).toBe('LOS');
    expect(result.reduce((n, t) => n + t.content.length, 0)).toBeLessThan(12000);
  });
});
