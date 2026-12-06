import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(24),
  JWT_REFRESH_SECRET: z.string().min(24),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().default(7),
  CUSTOMER_SERVICE_URL: z.string().url().default('http://localhost:3000'),
  DDOS_SERVICE_URL: z.string().url().default('http://127.0.0.1:8002'),
  DDOS_SERVICE_SECRET: z.string().min(16).optional(),
  BILLING_SERVICE_URL: z.string().url().default('http://127.0.0.1:3002'),
  INTERNAL_SERVICE_SECRET: z.string().min(16),
  ADMIN_PORTAL_ORIGIN: z.string().default('http://localhost:5173'),
  STAFF_PORTAL_URL: z.string().url().optional(),
  MAIL_HOST: z.string().default('mail.privateemail.com'),
  MAIL_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  MAIL_USER: z.string().default(''),
  MAIL_PASS: z.string().default(''),
  MAIL_FROM: z.string().default(''),
});

export const env = schema.refine(
  (values) => values.JWT_ACCESS_SECRET !== values.JWT_REFRESH_SECRET,
  { path: ['JWT_REFRESH_SECRET'], message: 'Staff access and refresh secrets must be different' },
).parse(process.env);
