import { prisma } from '../../db/prisma.js';

const defaults = {
  'billing.invoice_day': '1', 'billing.due_date_day': '10',
  'billing.late_fee_pct': '5', 'billing.auto_suspend': 'true', 'billing.reminder_days_before': '3',
  'payments.gateway_enabled': 'false', 'notifications.email_enabled': 'true', 'notifications.sms_enabled': 'false',
};

export async function getBillingSetting(key) {
  const row = await prisma.billingSetting.findUnique({ where: { key } });
  return row?.value ?? defaults[key];
}
export async function getBillingNumber(key, fallback) {
  const value = Number(await getBillingSetting(key)); return Number.isFinite(value) ? value : fallback;
}
export async function getBillingBoolean(key, fallback) {
  const value = await getBillingSetting(key); return value == null ? fallback : value === 'true';
}
export async function setBillingSetting(key, value, actorId) {
  if (!(key in defaults)) throw Object.assign(new Error('Unsupported billing setting'), { status: 400 });
  const valueType = typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string';
  return prisma.billingSetting.upsert({ where: { key }, create: { key, value: String(value), valueType, updatedBy: String(actorId || '') }, update: { value: String(value), valueType, updatedBy: String(actorId || '') } });
}
export async function listBillingSettings() {
  const rows = await prisma.billingSetting.findMany(); const map = Object.fromEntries(rows.filter((row) => row.key !== 'billing.grace_days').map((row) => [row.key, row.value]));
  return Object.entries({ ...defaults, ...map }).map(([key, value]) => ({ key, value }));
}
