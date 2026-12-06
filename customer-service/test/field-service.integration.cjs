const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { describe, it, before, after, mock } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { JwtService } = require('@nestjs/jwt');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/src/app.module');
const { customerJwtOptions, customerJwtSecret } = require('../dist/src/auth/jwt-options');
const { BillingClient } = require('../dist/src/billing/billing.client');
const { MailService } = require('../dist/src/mail/mail.service');
const { PrismaService } = require('../dist/src/prisma/prisma.service');

describe('WANCOM field service and billing downloads (HTTP + MySQL)', () => {
  let app;
  let db;
  let staff;
  let user;
  let other;
  let customerId;
  let otherId;
  let branchId;
  const send = mock.fn();
  const getInvoice = mock.fn();
  const getPayment = mock.fn();
  const billing = { getInvoice, getPayment };
  const timestamp = (date) => new Date(+date + 18_000_000).toISOString().slice(0, 16);
  const future = (days, hour) => timestamp(new Date(Date.now() + days * 86_400_000)).slice(0, 10) + 'T' + hour;
  const root = '/api/customer/me';
  const internal = '/internal/admin/field-service';
  before(async () => {
    send.mock.mockImplementation(async (email) => ({ accepted: [email] }));
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue({ send })
      .overrideProvider(BillingClient).useValue(billing).compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(PrismaService);
    const config = app.get(ConfigService);
    staff = { 'x-service-secret': config.getOrThrow('INTERNAL_SERVICE_SECRET') };
    branchId = 1500000000 + Math.floor(Math.random() * 100000000);
    const jwt = new JwtService({ secret: customerJwtSecret(config), signOptions: { ...customerJwtOptions, expiresIn: '5m' } });
    async function identity(branch) {
      const username = 'field-e2e-' + randomUUID();
      const customer = await db.customer.create({ data: { branchId: branch, areaId: 10,
          username, fullName: 'Field integration test', passwordHash: 'test-fixture', email: username + '@example.test' } });
      const session = await db.customerAuthSession.create({ data: { customerId: customer.id,
          tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 300000) } });
      return { id: customer.id, header: { Authorization: 'Bearer ' + jwt.sign({ sub: customer.id, sid: session.id, type: 'access', role: 'customer' }) } };
    }
    const a = await identity(branchId);
    customerId = a.id;
    user = a.header;
    const b = await identity(branchId + 1);
    otherId = b.id;
    other = b.header;
  });
  after(async () => {
    if (db && branchId) {
      await db.areaServiceNotice.deleteMany({ where: { branchId: { in: [branchId, branchId + 1] } } });
      await db.customer.deleteMany({ where: { id: { in: [customerId, otherId].filter(Number.isInteger) } } });
    }
    await app?.close();
  });
  it('enforces ownership, lifecycle, valid times and appointment email', async () => {
    const http = request(app.getHttpServer());
    const payload = { address: 'House 128, Street 6, Islamabad', reason: 'Moving home' };
    await http.post(root + '/connection-shifts').send(payload).expect(401);
    await http.post(root + '/connection-shifts').set(user).send({ address: '', reason: 'Moving' }).expect(400);
    const submitted = await http.post(root + '/connection-shifts').set(user).send(payload).expect(201);
    const id = submitted.body.id;
    await http.post(root + '/connection-shifts').set(user).send(payload).expect(409);
    assert.deepEqual((await http.get(root + '/connection-shifts').set(other).expect(200)).body, []);
    const central = { ...staff, 'x-field-role': 'super_admin' };
    const admin = { ...staff, 'x-field-role': 'admin' };
    const manager = { ...staff, 'x-field-role': 'manager', 'x-field-branches': String(branchId) };
    const wrongBranch = { ...manager, 'x-field-branches': String(branchId + 1) };
    const queue = internal + '/shifts';
    const patch = queue + '/' + id;
    const accept = { action: 'accept', branchId, areaId: 20, city: 'Islamabad', dealerId: null };
    await http.patch(patch).set(user).send({ action: 'inspect' }).expect(401);
    await http.get(queue).set(staff).expect(403);
    assert.ok((await http.get(queue).set(central).expect(200)).body.some((row) => row.id === id));
    assert.deepEqual((await http.get(queue).set(manager).expect(200)).body, []);
    await http.patch(patch).set(manager).send(accept).expect(404);
    await http.patch(patch).set(manager).send({ action: 'assign', branchId }).expect(403);
    await http.patch(patch).set(admin).send({ action: 'assign', branchId }).expect(200);
    assert.deepEqual((await http.get(queue).set(wrongBranch).expect(200)).body, []);
    assert.deepEqual((await http.get(queue).set(manager).expect(200)).body.map((row) => row.id), [id]);
    await http.patch(patch).set(wrongBranch).send({ action: 'reject', note: 'Wrong branch' }).expect(404);
    await http.patch(patch).set(central).send(accept).expect(403);
    await http.patch(patch).set(manager).send({ ...accept, branchId: branchId + 1 }).expect(403);
    await http.patch(patch).set(manager).send({ action: 'inspect' }).expect(409);
    await http.patch(patch).set(manager).send(accept).expect(200);
    await http.patch(patch).set(central).send({ action: 'assign', branchId: branchId + 1 }).expect(409);
    await http.patch(patch).set(manager).send({ action: 'inspect' }).expect(200);
    await http.patch(patch).set(manager).send({ action: 'complete' }).expect(409);
    await http.patch(patch).set(manager).send({ action: 'schedule', slot: future(3, '08:30') }).expect(400);
    await http.patch(patch).set(manager).send({ action: 'schedule', slot: future(3, '09:00') }).expect(200);
    const alternative = root + '/connection-shifts/' + id + '/appointment';
    await http.patch(alternative).set(other).send({ slot: future(4, '10:30') }).expect(409);
    await http.patch(alternative).set(user).send({ slot: future(4, '10:30') }).expect(200);
    await http.patch(patch).set(manager).send({ action: 'schedule', slot: future(4, '10:30') }).expect(200);
    assert.equal(send.mock.callCount(), 2);
    await http.patch(patch).set(manager).send({ action: 'complete' }).expect(200);
    const updated = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
    assert.equal(updated.address, payload.address);
    assert.equal(updated.areaId, 20);
    const completed = await db.connectionShift.findUniqueOrThrow({ where: { id } });
    assert.equal(completed.state, 'completed');
    assert.equal(completed.activeCustomerId, null);
    const next = await http.post(root + '/connection-shifts').set(user)
      .send({ address: 'House 54, Street 7, Islamabad', reason: 'Moving again' }).expect(201);
    assert.notEqual(next.body.id, id);
    assert.equal(next.body.state, 'submitted');
    const history = (await http.get(root + '/connection-shifts').set(user).expect(200)).body;
    assert.deepEqual(history.map((row) => row.state), ['submitted', 'completed']);
  });
  it('publishes, scopes, edits and resolves area notices', async () => {
    const http = request(app.getHttpServer());
    const myArea = (await db.customer.findUniqueOrThrow({ where: { id: customerId } })).areaId;
    const payload = { branchId, areaId: myArea, kind: 'maintenance', title: 'Fibre work', message: 'Planned work',
      startsAt: future(1, '12:00'), estimatedRestoreAt: future(1, '13:00') };
    const admin = { ...staff, 'x-field-role': 'admin' };
    const manager = { ...staff, 'x-field-role': 'manager', 'x-field-branches': String(branchId) };
    const wrongBranch = { ...manager, 'x-field-branches': String(branchId + 1) };
    const notices = internal + '/notices';
    await http.get(notices).set(staff).expect(403);
    await http.post(notices).set(manager).send({ ...payload, branchId: branchId + 1 }).expect(403);
    await http.post(notices).set(manager).send({ ...payload, areaId: null }).expect(400);
    await http.post(notices).set(admin).send({ ...payload, areaId: 999 }).expect(201);
    const { body: branchWide } = await http.post(notices).set(admin).send({ ...payload, branchId: branchId + 1, areaId: null }).expect(201);
    await http.patch(notices + '/' + branchWide.id).set(wrongBranch).send({ resolve: true }).expect(404);
    await http.post(notices).set(manager).send({ ...payload, estimatedRestoreAt: future(1, '11:00') }).expect(400);
    const { body: notice } = await http.post(notices).set(manager).send(payload).expect(201);
    assert.ok((await http.get(notices).set(admin).expect(200)).body.some((row) => row.id === notice.id));
    assert.ok((await http.get(notices).set(manager).expect(200)).body.some((row) => row.id === notice.id));
    assert.ok(!(await http.get(notices).set(wrongBranch).expect(200)).body.some((row) => row.id === notice.id));
    await http.patch(notices + '/' + notice.id).set(wrongBranch).send({ resolve: true }).expect(404);
    await http.patch(notices + '/' + branchWide.id).set(admin).send({ resolve: true }).expect(200);
    const scope = root + '/area-service-status';
    assert.deepEqual((await http.get(scope).set(other).expect(200)).body.items, []);
    assert.deepEqual((await http.get(scope).set(user).expect(200)).body.items.map((row) => row.id), [notice.id]);
    await http.patch(internal + '/notices/' + notice.id).set(manager).send({ ...payload, message: 'Updated work' }).expect(200);
    assert.equal((await http.get(scope).set(user).expect(200)).body.items[0].message, 'Updated work');
    const { body: resolved } = await http.patch(internal + '/notices/' + notice.id).set(manager).send({ resolve: true }).expect(200);
    assert.ok(resolved.resolvedAt);
    assert.deepEqual((await http.get(scope).set(user).expect(200)).body.items, []);
  });
  it('authorizes PDFs against ownership and payment status', async () => {
    getInvoice.mock.mockImplementation(async () => ({ customerId, invoiceNumber: 'WCM-TEST', status: 'issued', total: 1500 }));
    getPayment.mock.mockImplementation(async () => ({ customerId, paymentNumber: 'PAY-TEST', status: 'pending' }));
    const http = request(app.getHttpServer());
    const invoice = root + '/invoices/1/document';
    const receipt = root + '/payments/1/receipt';
    await http.get(invoice).expect(401);
    await http.get(invoice).set(other).expect(404);
    const document = await http.get(invoice).set(user).expect(200);
    assert.equal(Buffer.from(document.body.base64, 'base64').subarray(0, 4).toString(), '%PDF');
    await http.get(receipt).set(user).expect(409);
    getPayment.mock.mockImplementation(async () => ({ customerId, paymentNumber: 'PAY-TEST', status: 'succeeded', amount: 1500, method: 'cash' }));
    await http.get(receipt).set(other).expect(404);
    const confirmed = await http.get(receipt).set(user).expect(200);
    assert.equal(confirmed.body.filename, 'WANCOM-receipt-PAY-TEST.pdf');
  });
});
