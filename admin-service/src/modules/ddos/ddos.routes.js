import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../lib/async-handler.js';
import { allowRoles } from '../../middleware/auth.js';

const prediction = z.strictObject({
  profileId: z.string().min(1).max(40),
  values: z.record(z.string().regex(/^f(?:[0-9]|[12][0-9]|3[01])$/), z.number().finite().min(-1e15).max(1e15)).default({}),
});

async function requestDetector(path, body) {
  let response;
  try {
    response = await fetch(new URL(path, env.DDOS_SERVICE_URL), {
      method: body ? 'POST' : 'GET',
      headers: { 'x-service-secret': env.DDOS_SERVICE_SECRET || env.INTERNAL_SERVICE_SECRET,
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    });
  } catch {
    throw Object.assign(new Error('DDoS detection service is unavailable'), { status: 503 });
  }
  if (response.status === 422) {
    const info = await response.json();
    throw Object.assign(new Error(typeof info.detail === 'string' ? info.detail : 'Enter valid traffic measurements.'), { status: 422 });
  }
  if (!response.ok) throw Object.assign(new Error('DDoS detection service is unavailable'), { status: 503 });
  return response.json();
}

export const ddosRouter = Router();
ddosRouter.use(allowRoles('super_admin', 'admin'));
ddosRouter.get('/profiles', asyncHandler(async (_req, res) => {
  res.set('Cache-Control', 'no-store').json(await requestDetector('/profiles'));
}));
ddosRouter.post('/predict', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await requestDetector('/predict', prediction.parse(req.body)));
}));
