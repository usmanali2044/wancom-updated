import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function cnicKey() {
  const key = process.env.CNIC_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error('Set CNIC_ENCRYPTION_KEY to 32 random bytes encoded as hex');
  return Buffer.from(key, 'hex');
}

export function encryptDealerCnic(value) {
  if (value == null) return value;
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cnicKey(), nonce);
  cipher.setAAD(Buffer.from('dealer'));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return 'v1:' + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function decryptDealerCnic(value) {
  if (value == null) return value;
  if (!value.startsWith('v1:')) throw new Error('CNIC storage migration is required');
  const bytes = Buffer.from(value.slice(3), 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', cnicKey(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from('dealer'));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
}
