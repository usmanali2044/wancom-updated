import { connectionRouter, publicConnectionRouter } from './modules/connections/connections.routes.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/error-handler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { portalOrigins } from './modules/auth/browser-session.js';
import { staffRouter } from './modules/staff/staff.routes.js';
import { locationRouter } from './modules/locations/location.routes.js';
import { customerRouter } from './modules/customers/customer.routes.js';
import { fieldRouter } from './modules/customers/field.routes.js';
import { complaintRouter } from './modules/customers/complaint.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { packageEngineRouter } from './modules/package-engine/package-engine.routes.js';
import { billingRouter } from './modules/billing/billing.routes.js';
import { systemConfigRouter } from './modules/system-configs/system-config.routes.js';
import { dealerRouter } from './modules/dealers/dealer.routes.js';
import { ddosRouter } from './modules/ddos/ddos.routes.js';
import { nocRouter } from './modules/noc/noc.routes.js';
import { internalDispatchRouter, technicianRouter } from './modules/technicians/technician.routes.js';
import { internalDealerRouter } from './modules/dealers/internal-dealer.routes.js';

export const app = express();
app.set('trust proxy', 1);
app.use(pinoHttp({
  serializers: { req: (record) => ({ ...record, url: record.url?.split('?')[0], query: undefined }) },
  redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', 'req.headers["x-service-secret"]'],
}));
app.use(helmet());
app.use(cors({ origin: portalOrigins, credentials: true }));
const parseJson = express.json({ limit: '2mb' });
app.use((req, res, next) => {
  // Receipt submissions have their own size limit after dealer authentication.
  if (req.method === 'POST' && /^\/api\/dealers\/[0-9]+\/bandwidth\/payments\/?$/i.test(req.path)) return next();
  return parseJson(req, res, next);
});
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 100 }), authRouter);
app.get('/health', (req, res) => res.json({ status: 'ok', service: 'admin-service' }));
app.use('/internal/dealers', internalDealerRouter);
app.use('/internal/technician-dispatch', internalDispatchRouter);
app.use('/api/public/connections', rateLimit({ windowMs: 15 * 60 * 1000, limit: 45 }), publicConnectionRouter);
app.use('/api', authenticate);
app.use('/api/connections', connectionRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/staff', staffRouter);
app.use('/api/locations', locationRouter);
app.use('/api/customers', customerRouter);
app.use('/api/complaints', complaintRouter);
app.use('/api/feedback', complaintRouter);
app.use('/api/field-service', fieldRouter);
app.use('/api/audit-logs', auditRouter);
app.use('/api/package-engine', packageEngineRouter);
app.use('/api/billing', billingRouter);
app.use('/api/system-configs', systemConfigRouter);
app.use('/api/dealers', dealerRouter);
app.use('/api/ddos', ddosRouter);
app.use('/api/noc', nocRouter);
app.use('/api/technician-jobs', technicianRouter);
app.use(notFound);
app.use(errorHandler);
