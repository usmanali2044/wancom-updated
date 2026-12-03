import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3002),
  DATABASE_URL: z.string().min(1),
  CUSTOMER_SERVICE_URL: z.string().url().default('http://127.0.0.1:3000'),
  ADMIN_SERVICE_URL: z.string().url().default('http://127.0.0.1:3001'),
  INTERNAL_SERVICE_SECRET: z.string().min(16),
  DEMO_GATEWAY_SECRET: z.string().min(16),
  STRIPE_SECRET_KEY: z.string().regex(/^(?:sk|rk|rkcs)_test_[A-Za-z0-9_]+$/).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().regex(/^whsec_[A-Za-z0-9]+$/).optional(),
  STRIPE_CHECKOUT_RETURN_URL: z.string().url().optional(),
  SAFEPAY_SANDBOX_PUBLIC_KEY: z.string().regex(/^sec_[a-f0-9-]+$/i).optional(),
  SAFEPAY_SANDBOX_SECRET: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  SAFEPAY_SANDBOX_INVOICE_ID: z.coerce.number().int().positive().optional(),
  APP_TIMEZONE: z.string().default('Asia/Karachi'),
  ENABLE_BILLING_JOBS: z.string().default('true').transform((v) => v === 'true' || v === '1'),
  DEMO_MODE: z.string().default('false').transform((v) => v === 'true' || v === '1'),
  MAIL_HOST: z.string().optional().default('smtp.gmail.com'),
  MAIL_PORT: z.coerce.number().default(587),
  MAIL_USER: z.string().optional().default(''),
  MAIL_PASS: z.string().optional().default(''),
  MAIL_FROM: z.string().default('WANCOM Billing <billing@wancom.pk>'),
});

export const env = schema.refine((values) => {
  if (!values.STRIPE_SECRET_KEY && !values.STRIPE_WEBHOOK_SECRET && !values.STRIPE_CHECKOUT_RETURN_URL) return true;
  if (!values.STRIPE_SECRET_KEY || !values.STRIPE_WEBHOOK_SECRET || !values.STRIPE_CHECKOUT_RETURN_URL) return false;
  try {
    const url = new URL(values.STRIPE_CHECKOUT_RETURN_URL);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch {
    return false;
  }
}, { message: 'Stripe test key, webhook secret and HTTPS or loopback return URL are required together' }).parse(process.env);
