import { BadRequestException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export function normalizeCnic(input: unknown) {
  if (typeof input !== 'string') return null;
  const match = /^(\d{5})-?(\d{7})-?(\d)$/.exec(input.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

export function requireCnic(input: unknown) {
  const cnic = normalizeCnic(input);
  if (!cnic) throw new BadRequestException('Enter a 13-digit CNIC');
  return cnic;
}

export function cnicKey(purpose: string) {
  const key = process.env.CNIC_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error('Set CNIC_ENCRYPTION_KEY to 32 random bytes encoded as hex');
  return createHmac('sha256', Buffer.from(key, 'hex')).update(purpose).digest();
}

type CnicContext = 'customer' | 'connection';

export function encryptCnic(value: string, context: CnicContext) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cnicKey('cnic encryption v1'), nonce);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return 'v1:' + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function decryptCnic(value: string | null, context: CnicContext) {
  if (value === null) return null;
  if (!value.startsWith('v1:')) throw new Error('CNIC storage migration is required');
  const bytes = Buffer.from(value.slice(3), 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', cnicKey('cnic encryption v1'), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
}

export function cnicLookup(cnic: string) {
  return createHmac('sha256', cnicKey('cnic exact lookup v1')).update(cnic).digest('hex');
}

export function customerCnic(cnic: string | null) {
  return { cnic: cnic === null ? null : encryptCnic(cnic, 'customer'), cnicLookup: cnic === null ? null : cnicLookup(cnic) };
}

export const normalizedAddress = (address: string) => address.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();

export function connectionDuplicateKey(cnic: string, areaId: number, address: string) {
  return createHmac('sha256', cnicKey('connection duplicate lookup v1'))
    .update(JSON.stringify([cnic, areaId, normalizedAddress(address)])).digest('hex');
}
