import { BadRequestException, ConflictException } from '@nestjs/common';

export function serviceTime(value: unknown, appointment = false, now = Date.now()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new BadRequestException('Enter a valid date and time in Pakistan time');
  }
  const date = new Date(value + ':00+05:00');
  if (!Number.isFinite(+date) || new Date(+date + 18_000_000).toISOString().slice(0, 16) !== value) {
    throw new BadRequestException('Enter a valid calendar date');
  }
  const hour = Number(value.slice(11, 13));
  if (appointment && (+date <= now || hour < 9 || hour >= 17 || !['00', '30'].includes(value.slice(14)))) {
    throw new BadRequestException('Choose a future 30-minute appointment between 9 AM and 5 PM Pakistan time');
  }
  return date;
}

export function requiredText(value: unknown, max: number, field: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < 3 || text.length > max) throw new BadRequestException(field + ' must be 3–' + max + ' characters');
  return text;
}

export function requireState(state: string, ...allowed: string[]) {
  if (!allowed.includes(state)) throw new ConflictException('This action is unavailable at the current step. Refresh the request.');
}
