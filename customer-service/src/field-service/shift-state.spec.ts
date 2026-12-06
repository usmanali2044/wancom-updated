import { requiredText, requireState, serviceTime } from './shift-state';

describe('Connection shift validation', () => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  it.each(['2030-01-02T08:30', '2030-01-02T17:00', '2030-01-02T09:15', '2030-02-30T10:00', '2029-12-31T10:00'])('rejects invalid installation slot %s', (slot) => {
    expect(() => serviceTime(slot, true, now)).toThrow();
  });
  it('converts the first and last eligible slots from PKT', () => {
    expect(serviceTime('2030-01-02T09:00', true, now).toISOString()).toBe('2030-01-02T04:00:00.000Z');
    expect(serviceTime('2030-01-02T16:30', true, now).toISOString()).toBe('2030-01-02T11:30:00.000Z');
  });
  it('validates the text and prevents skipping workflow steps', () => {
    expect(requiredText('  House 10  ', 30, 'Address')).toBe('House 10');
    expect(() => requiredText('   ', 30, 'Address')).toThrow();
    expect(() => requireState('submitted', 'inspected')).toThrow();
    expect(() => requireState('accepted', 'accepted')).not.toThrow();
  });
});
