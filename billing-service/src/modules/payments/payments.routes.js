import { Router } from 'express';
import { asyncHandler } from '../../lib/async-handler.js';
import { applyRoleMasking } from '../../lib/masking.js';
import { httpError } from '../../middleware/error-handler.js';
import { createSafepayCheckout, sandboxInvoiceForCustomer, safepaySandboxEnabled, verifySafepayCheckout } from '../safepay/safepay.service.js';
import { createStripeCheckout, stripeCheckoutEnabled } from '../stripe/stripe.service.js';
import { env } from '../../config/env.js';
import {
  getCredit,
  getPayment,
  initiatePayment,
  listPayments,
  manualCreditAdjustment,
  processDemoResult,
  recordStaffCollection,
  signDemoPayload,
} from './payments.service.js';

export const paymentsRouter = Router();

function scopedCities(actor) {
  if (actor?.actorRole === 'manager') return actor.actorCities || [];
  return null;
}
function scopedBranches(actor) { return actor?.actorRole === 'manager' ? (actor.actorBranchIds || []) : null; }

const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'field_agent'];
function scopedDealers(actor) {
  if (dealerRoles.includes(actor?.actorRole)) return actor.actorDealerId ? [actor.actorDealerId] : [];
  return actor?.actorDealerIds?.length ? actor.actorDealerIds : null;
}

paymentsRouter.get('/', asyncHandler(async (req, res) => {
  const cities = scopedCities(req.actor);
  const dealers = scopedDealers(req.actor);
  const branches = scopedBranches(req.actor);
  if ((cities && !cities.length) || (dealers && !dealers.length) || (branches && !branches.length)) return res.json({ items: [], total: 0, page: 1, pageSize: 20, pages: 0 });
  const result = await listPayments({ ...req.query, cities: cities || undefined, dealerIds: dealers || undefined, branchIds: branches || undefined });
  res.json({
    ...result,
    items: result.items.map((item) => applyRoleMasking(item, req.actor?.actorRole)),
  });
}));

paymentsRouter.post('/', asyncHandler(async (req, res) => {
  const customerId = req.actor?.actorRole === 'customer'
    ? Number(req.actor.actorId)
    : Number(req.body.customerId);
  if (!customerId) throw httpError(400, 'customerId is required');

  const result = await initiatePayment({
    ...req.body,
    customerId,
    createdByType: req.actor?.actorRole === 'customer' ? 'customer' : req.body.createdByType || 'staff',
    createdById: req.actor?.actorId || req.body.createdById,
  });
  res.status(201).json(result);
}));

async function collect(req, res, forcedMethod) {
  const allowed = ['super_admin', 'admin', 'finance', 'dealer_owner', 'dealer_admin', 'billing_staff', 'field_agent'];
  if (!allowed.includes(req.actor?.actorRole)) throw httpError(403, 'This role cannot record payment collections');
  const result = await recordStaffCollection({ ...req.body, method: forcedMethod || req.body.method, actorId: Number(req.actor.actorId), actorDealerId: req.actor.actorDealerId, idempotencyKey: req.body.idempotencyKey });
  res.status(201).json(result);
}

paymentsRouter.post('/collection', asyncHandler(async (req, res) => collect(req, res)));
paymentsRouter.post('/cash', asyncHandler(async (req, res) => collect(req, res, 'cash')));

paymentsRouter.get('/customer/:customerId/credit', asyncHandler(async (req, res) => {
  if (req.actor?.actorRole === 'customer' && String(req.params.customerId) !== String(req.actor.actorId)) {
    throw httpError(403, 'Forbidden');
  }
  const credit = await getCredit(req.params.customerId);
  res.json(applyRoleMasking(credit, req.actor?.actorRole));
}));

paymentsRouter.post('/credits/adjustment', asyncHandler(async (req, res) => {
  if (!['super_admin', 'admin'].includes(req.actor?.actorRole)) {
    throw httpError(403, 'Credit adjustments require Admin or Super Admin');
  }
  const result = await manualCreditAdjustment({
    customerId: Number(req.body.customerId),
    amount: req.body.amount,
    reason: req.body.reason,
    actorId: req.actor.actorId,
    actorRole: req.actor.actorRole,
  });
  res.json(result);
}));

paymentsRouter.get('/checkout-capabilities', asyncHandler(async (req, res) => {
  const safepayInvoiceId = req.actor?.actorRole === 'customer' ? await sandboxInvoiceForCustomer(Number(req.actor.actorId)) : null;
  res.set('Cache-Control', 'no-store');
  res.json({ stripeTestMode: stripeCheckoutEnabled,
    safepayTestMode: safepaySandboxEnabled && !env.SAFEPAY_SANDBOX_INVOICE_ID, safepayInvoiceId });
}));

for (const [route, operation] of [['safepay-checkout', createSafepayCheckout], ['safepay-verify', verifySafepayCheckout]]) {
  paymentsRouter.post('/' + route, asyncHandler(async (req, res) => {
    if (req.actor?.actorRole !== 'customer') throw httpError(403, 'Customer session required');
    const invoiceId = Number(req.body.invoiceId);
    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) throw httpError(400, 'Invalid invoice ID');
    res.json(await operation(Number(req.actor.actorId), invoiceId));
  }));
}

paymentsRouter.post('/stripe-checkout', asyncHandler(async (req, res) => {
  if (req.actor?.actorRole !== 'customer') throw httpError(403, 'Customer session required');
  const checkout = await createStripeCheckout(Number(req.actor.actorId), req.body);
  res.status(201).json(checkout);
}));

paymentsRouter.get('/:id', asyncHandler(async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) throw httpError(404, 'Payment not found');
  const payment = await getPayment(req.params.id);
  if (!payment) throw httpError(404, 'Payment not found');
  if (req.actor?.actorRole === 'customer' && String(payment.customerId) !== String(req.actor.actorId)) {
    throw httpError(403, 'Forbidden');
  }
  const cities = scopedCities(req.actor);
  if (cities && payment.city && !cities.includes(payment.city)) {
    throw httpError(403, 'Payment outside assigned cities');
  }
  const dealers = scopedDealers(req.actor);
  if (dealers && (!payment.dealerId || !dealers.includes(payment.dealerId))) throw httpError(403, 'Payment outside assigned dealer');
  const branches = scopedBranches(req.actor);
  if (branches && (!payment.branchId || !branches.includes(payment.branchId))) throw httpError(403, 'Payment outside assigned branch');
  res.json(applyRoleMasking(payment, req.actor?.actorRole));
}));

paymentsRouter.post('/:id/demo-result', asyncHandler(async (req, res) => {
  if (!env.DEMO_MODE) throw httpError(404, 'Demo checkout is disabled');
  if (!/^\d+$/.test(String(req.params.id))) throw httpError(404, 'Payment not found');
  const payment = await getPayment(req.params.id);
  if (!payment) throw httpError(404, 'Payment not found');
  if (req.actor?.actorRole === 'customer' && String(payment.customerId) !== String(req.actor.actorId)) {
    throw httpError(403, 'Forbidden');
  }

  const outcome = req.body.outcome;
  if (!['success', 'failed', 'pending', 'cancelled'].includes(outcome)) {
    throw httpError(400, 'Invalid demo outcome');
  }

  let signature = req.body.signature || req.headers['x-demo-signature'];
  const payload = {
    paymentId: Number(req.params.id),
    outcome,
    providerReference: payment.providerReference,
  };

  if (!signature && ['super_admin', 'admin'].includes(req.actor?.actorRole) && payment.method === 'cash') {
    signature = signDemoPayload(payload);
  }

  const result = await processDemoResult({
    paymentId: Number(req.params.id),
    outcome,
    signature,
    rawPayload: payload,
  });
  res.json(result);
}));
