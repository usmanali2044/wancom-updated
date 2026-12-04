import { BadRequestException } from '@nestjs/common';

export const isPhoneNumber = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9]{11}$/.test(value);

export function requirePhone(value: unknown, mobile = false): string {
  if (!isPhoneNumber(value) || (mobile && !value.startsWith('03'))) {
    throw new BadRequestException(mobile
      ? 'Enter an 11-digit mobile number starting with 03'
      : 'Phone number must contain exactly 11 digits');
  }
  return value;
}

export function optionalPhone(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return value === null || value === '' ? null : requirePhone(value);
}
