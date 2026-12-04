# WANCOM Billing & Payment Microservice

## Safepay sandbox checkout

With `SAFEPAY_SANDBOX_PUBLIC_KEY` and `SAFEPAY_SANDBOX_SECRET` configured in a
non-production environment, customers can open Safepay Test Mode checkout for
their own issued, partially paid or overdue invoices with a positive balance.
`SAFEPAY_SANDBOX_INVOICE_ID` is an optional restriction for a single-invoice demo;
leave it unset for ordinary local testing. It is not required to enable checkout.
The capabilities endpoint includes `safepayTestMode` and retains `safepayInvoiceId`
for older app builds. The mobile app refreshes availability and distinguishes
payment-service outages from disabled gateways. No invoice is marked paid based
on a browser redirect; settlement still requires the verified matching sandbox
payment. For Android USB testing, reverse port 3002 for the checkout return page.

> Implementation status: the Express/MySQL service described below is implemented. It now supports dealer-scoped invoices and reports, monthly summaries, cash/bank-transfer/cheque collections, advance payments, append-only billing transactions, reminders, automatic overdue suspension/reactivation, and runtime billing settings. The online gateway remains disabled for now; the older signed simulation endpoints remain only for backward-compatible FYP testing.

> The Prisma schema in `prisma/schema.prisma` is the database source of truth. Apply it with `npm run prisma:push`. Invoices and payments are created through the billing workflow. Historical simulator notes below describe the original demo.

## Original implementation contract

This document is the implementation specification for the third WANCOM backend microservice. A future agent should build the service inside this `billing-service/` directory and integrate it with the existing Customer Service, Admin Service, Customer App, and Admin Portal.

## 1. Objective

Implement FYP section **6.4 Billing and Payment Gateway** as a demo-ready but correctly structured microservice:

- Automatically generate monthly invoices.
- Track billing periods, due dates, subscription expiry, and renewals.
- Support advance payments and customer credit balances.
- Activate or suspend customer service based on payment state.
- Provide a safe simulated online payment gateway until a real provider is selected.
- Maintain transaction logs, invoice history, payment history, and immutable audit events.
- Provide payment-status reports for Admin/Super Admin/Manager.
- Send/log payment reminders and payment-result notifications by email/SMS.
- Keep all three backend services connected without directly sharing database tables.

This service must use **JavaScript + Express + MySQL**. Use Prisma as the MySQL ORM because the existing Admin Service already follows this approach.

## 2. Existing project state — read before coding

Current workspace:

```text
ISP-Customer-Code/
├── customer-service/   NestJS + TypeScript + Prisma + MySQL (port 3000)
├── admin-service/      Express + JavaScript + Prisma + MySQL (port 3001)
├── admin-portal/       React + Vite + Zustand/TanStack Query (port 5173)
├── customer-app/       Expo React Native + Zustand/TanStack Query
└── billing-service/    Build the new Express service here (port 3002)
```

Existing databases:

```text
isp_customer
isp_admin
```

Create a separate database:

```text
isp_billing
```

Important current behavior:

- `customer-service` is the source of truth for customer profile, status, package, package discount, add-ons, and service requests.
- `admin-service` is the source of truth for staff accounts, roles, assigned cities, sessions, and admin audit logs.
- The Customer App talks only to `customer-service`.
- The Admin Portal talks only to `admin-service`.
- Internal service communication currently uses `x-service-secret`.
- Customer status values are `active`, `expired`, and `suspended`.
- Cities are currently limited to `Islamabad`, `Karachi`, and `Rawalpindi`.
- An approved package/add-on already updates the customer record in Customer Service.
- Customer Service currently has a temporary computed `GET /api/customer/me/bill` preview.
- Admin customer details currently have a temporary computed billing summary.

### Critical migration rule

Once Billing Service is working, it must become the source of truth for invoices, payments, credits, transaction history, due amounts, and payment reports. Do not maintain two independent billing systems.

Replace the temporary Customer Service bill calculation with a proxy/read model from Billing Service. Customer Service may retain a safe fallback only if Billing Service is unavailable, clearly marked as an estimate.

## 3. Required architecture

```text
Customer App
    |
    v
Customer Service :3000  <----internal HTTP---->  Billing Service :3002
    ^                                               ^
    |                                               |
Admin Service :3001  <-------internal HTTP----------+
    ^
    |
Admin Portal :5173
```

Rules:

1. Customer App must not call Billing Service directly. Add customer-facing proxy endpoints to Customer Service.
2. Admin Portal must not call Billing Service directly. Add admin-facing proxy endpoints to Admin Service.
3. Billing Service must never read `isp_customer` or `isp_admin` tables directly.
4. Services communicate through versioned internal HTTP APIs and a shared service secret.
5. Never expose internal service secrets to React or React Native clients.
6. Use request timeouts, idempotency keys, retries for safe internal operations, and structured logging.
7. For this FYP, HTTP plus an outbox/retry table is sufficient; RabbitMQ/Kafka is not required.

## 4. Technology requirements

- Node.js
- Express 5
- JavaScript ES modules (`"type": "module"`)
- MySQL
- Prisma
- Zod request/environment validation
- JWT only if needed internally; prefer the existing service-secret pattern
- `helmet`, `cors`, `express-rate-limit`
- `pino`/`pino-http` with secrets and authorization headers redacted
- `node-cron` for demo monthly/daily jobs
- `nodemailer` for optional email delivery
- Node built-in test runner or Jest/Supertest

Suggested directory structure:

```text
billing-service/
├── package.json
├── .env.example
├── prisma/
│   ├── schema.prisma
│   └── seed.js
├── sql/
│   └── billing.sql
├── src/
│   ├── app.js
│   ├── server.js
│   ├── config/env.js
│   ├── db/prisma.js
│   ├── middleware/
│   │   ├── internal-auth.js
│   │   ├── error-handler.js
│   │   └── request-context.js
│   ├── integrations/
│   │   ├── customer-service.client.js
│   │   └── notification.client.js
│   ├── modules/
│   │   ├── billing-profiles/
│   │   ├── invoices/
│   │   ├── payments/
│   │   ├── credits/
│   │   ├── reports/
│   │   ├── notifications/
│   │   └── demo-gateway/
│   ├── jobs/
│   │   ├── generate-monthly-invoices.js
│   │   ├── mark-overdue.js
│   │   ├── enforce-service-status.js
│   │   └── send-payment-reminders.js
│   └── lib/
│       ├── money.js
│       ├── idempotency.js
│       └── audit.js
└── tests/
```

## 5. Database design

All currency values must use `DECIMAL(12,2)`. Never use floating-point values for stored money.

### `billing_profiles`

One record per Customer Service customer.

- `id`
- `customer_id` — unique external Customer Service ID
- `customer_username`
- `customer_name`
- `city`
- `email`
- `phone`
- `billing_day` — default 1
- `grace_days` — default 7
- `credit_balance`
- `status` — active/disabled
- `last_customer_sync_at`
- timestamps

Customer contact fields are a billing snapshot/cache, not the master customer record.

### `invoices`

- `id`
- `invoice_number` — unique, e.g. `WCM-2026-000001`
- `customer_id`
- `billing_period_start`
- `billing_period_end`
- `issued_at`
- `due_at`
- `subtotal`
- `discount_total`
- `installation_total`
- `tax_total` — default 0 for current FYP
- `credit_applied`
- `total`
- `paid_amount`
- `balance_due`
- `status` — draft/issued/partial/paid/overdue/void
- `paid_at`
- `notes`
- timestamps

Unique constraint: customer + billing period. Monthly jobs must be safe to run more than once.

### `invoice_items`

- `id`
- `invoice_id`
- `type` — package/addon/discount/installation/adjustment/tax
- `reference_type`
- `reference_id`
- `description`
- `quantity`
- `unit_amount`
- `line_total`
- `metadata_json`

Invoice items are immutable snapshots. Later package-price changes must not alter old invoices.

### `payments`

- `id`
- `payment_number` — unique
- `customer_id`
- `invoice_id` — nullable for advance payment
- `amount`
- `method` — demo_card/jazzcash/easypaisa/bank_transfer/cash/credit
- `status` — initiated/pending/succeeded/failed/cancelled/refunded
- `provider_reference`
- `idempotency_key` — unique
- `received_at`
- `failure_reason`
- `created_by_type` — customer/staff/system
- `created_by_id`
- timestamps

### `payment_transactions`

Immutable gateway-attempt log:

- `id`
- `payment_id`
- `event_type`
- `provider`
- `provider_reference`
- `safe_request_json`
- `safe_response_json`
- `signature_verified`
- `created_at`

Never store card number, CVV, bank password, OTP, gateway secret, authorization headers, or raw sensitive provider payloads.

### `credit_ledger`

- `id`
- `customer_id`
- `type` — advance_payment/credit_applied/refund/manual_adjustment
- `amount` — signed value or separate debit/credit fields
- `payment_id`
- `invoice_id`
- `reason`
- `created_by_type`
- `created_by_id`
- `created_at`

The ledger is append-only. Do not silently edit balances.

### `notification_logs`

- `id`
- `customer_id`
- `invoice_id`
- `channel` — email/sms/demo
- `template` — invoice_issued/due_reminder/overdue/payment_success/payment_failed/service_suspended/service_activated
- `destination_masked`
- `status` — queued/sent/failed/demo_logged
- `provider_reference`
- `safe_error`
- timestamps

### `service_actions`

Tracks activation/suspension calls to Customer Service:

- `id`
- `customer_id`
- `action` — activate/suspend
- `reason`
- `invoice_id`
- `status` — pending/succeeded/failed
- `attempt_count`
- `last_error`
- `processed_at`
- timestamps

### `billing_audit_logs`

- `id`
- `actor_type` — customer/staff/system/service
- `actor_id`
- `actor_role`
- `action`
- `entity_type`
- `entity_id`
- `safe_metadata_json`
- `ip_address`
- `created_at`

## 6. Billing rules

### Monthly invoice calculation

Invoice subtotal should be calculated from an immutable customer-service snapshot:

```text
Package monthly price
- package-specific discount
+ active add-on monthly charges
+ installation fee only for a brand-new connection
+ approved manual adjustment, if any
- available advance-payment credit
= invoice total / balance due
```

Rules:

- Existing subscribers upgrading, downgrading, renewing, or requesting add-ons have installation fee `Rs 0`.
- Package installation fee is charged only when an authorized new-connection workflow explicitly marks it chargeable.
- Pending package/add-on requests are not billable.
- Approved package/add-on changes affect the next invoice unless staff explicitly chooses immediate prorating. Proration may be left out of the first FYP version.
- Discounts must be captured as invoice items and snapshots.
- Advance credit automatically applies to the oldest open invoice first, then remains as credit.
- One monthly invoice per customer/billing period.
- Partial payments update `paid_amount` and `balance_due` but do not mark the invoice paid until balance reaches zero.

### Status automation

- Successful full payment: mark invoice paid and request Customer Service to activate the customer/extend expiry.
- Due date passed with balance remaining: invoice becomes overdue.
- Grace period passed with balance remaining: request Customer Service to suspend the customer.
- Advance payment: increase credit; do not generate fake paid invoices.
- Later invoice generation consumes credit and may immediately mark the invoice paid.
- Every automatic activation/suspension must be idempotent and recorded in `service_actions` and audit logs.

## 7. Demo payment gateway

There is no real payment provider yet. Implement a simulated gateway that looks and behaves like a real asynchronous integration.

Supported demo methods:

- Demo Card
- JazzCash Demo
- EasyPaisa Demo
- Bank Transfer Demo
- Cash entry by authorized staff

Required flow:

1. Customer selects an open invoice or advance-payment amount.
2. Customer App asks for final confirmation showing amount and method.
3. Customer Service calls Billing Service to create an `initiated` payment.
4. Billing Service returns a safe demo checkout session/reference.
5. Demo screen provides controlled outcomes: success, failed, pending, cancelled.
6. Outcome must be processed through a simulated signed callback/webhook, not by directly trusting a client-supplied `success: true`.
7. Verify a demo HMAC signature and enforce idempotency.
8. On success, allocate payment to invoice or credit ledger.
9. Trigger invoice/status update and notification logging.

Do not collect or store real card numbers, CVV, PIN, OTP, bank credentials, or CNIC images. A demo form may display clearly fake fields and test values only.

## 8. Service-to-service contracts

Use an internal header such as:

```http
x-service-secret: shared-long-random-secret
x-request-id: uuid
```

### Billing Service calling Customer Service

Add/confirm these internal Customer Service endpoints:

```text
GET   /internal/billing/customers/:id/billing-snapshot
PATCH /internal/billing/customers/:id/service-status
POST  /internal/billing/customers/:id/renewal-applied
```

Billing snapshot response should include only required fields:

```json
{
  "customerId": 356,
  "username": "khi.paid.02",
  "fullName": "Customer Name",
  "city": "Karachi",
  "email": "customer@example.com",
  "phone": "03XXXXXXXXX",
  "status": "active",
  "expiresAt": "2026-10-27T00:00:00.000Z",
  "package": {
    "id": 3,
    "name": "25Mbps-Monthly",
    "monthlyPricePkr": 2500,
    "installationFeePkr": 2200
  },
  "discount": {
    "id": 2,
    "name": "Loyalty Rs 250 Off",
    "type": "fixed",
    "value": 250
  },
  "activeAddons": [
    { "code": "tv_cable", "name": "TV Cable", "monthlyPricePkr": 600 }
  ],
  "isExistingSubscriber": true
}
```

### Customer-facing proxy endpoints in Customer Service

```text
GET  /api/customer/me/invoices
GET  /api/customer/me/invoices/:id
GET  /api/customer/me/billing-summary
GET  /api/customer/me/payments
GET  /api/customer/me/credit
POST /api/customer/me/payments
POST /api/customer/me/payments/:id/demo-result
POST /api/customer/me/advance-payments
```

Customer Service must derive `customerId` from the authenticated JWT. Never accept a customer ID from the Customer App for `me` endpoints.

### Admin-facing proxy endpoints in Admin Service

```text
GET  /api/billing/dashboard
GET  /api/billing/invoices
GET  /api/billing/invoices/:id
GET  /api/billing/customers/:customerId/summary
GET  /api/billing/customers/:customerId/history
GET  /api/billing/payments
GET  /api/billing/reports/payment-status
POST /api/billing/payments/cash
POST /api/billing/credits/adjustment
POST /api/billing/jobs/generate-monthly
POST /api/billing/jobs/enforce-status
```

Admin Service must pass trusted actor context to Billing Service:

```text
x-actor-id
x-actor-role
x-actor-cities
```

Billing Service must validate this context only after validating the internal service secret.

## 9. Roles, city scope, and sensitive-data rules

### Super Admin

- View invoices/payments across all three cities.
- View full customer billing contact details.
- View safe transaction references and sanitized gateway events.
- Run demo billing jobs.
- Enter cash payment, refund/void where allowed, and make audited credit adjustments.
- Must never see gateway secrets, CVV, PIN, OTP, or raw sensitive payloads.

### Admin

- View all operational customer/invoice/payment details.
- Enter cash payments and perform permitted adjustments.
- View reports.
- No access to secrets or raw provider payloads.

### Manager

- See billing records only for assigned cities.
- See customer name, username, masked phone/email, invoice number, package, add-ons, totals, due date, and payment status.
- May record/verify a permitted cash collection only if product rules enable it.
- Must not see full email/phone, internal notes, IP address, raw gateway response, provider account identifiers, tokens, secrets, staff-wide reports, or customers outside assigned cities.

Masking examples:

```text
us***@gmail.com
03******44
Provider reference: DEMO-****-4821
```

Enforce role/city scope on the server. Hiding UI columns is not authorization.

## 10. Admin Portal requirements

Add these pages/routes to the existing React portal:

```text
/billing
/billing/invoices
/billing/invoices/:id
/billing/payments
/billing/reports
```

Billing dashboard should show:

- Total issued this month
- Total collected
- Outstanding amount
- Overdue amount
- Paid/partial/overdue customer counts
- Collections by Islamabad/Karachi/Rawalpindi
- Payment-method breakdown
- Recent transactions
- Upcoming due dates

Customer Details must show:

- Current package price
- Discount
- Active add-ons and each charge
- Installation fee (`Rs 0` for existing subscriber)
- Current due amount
- Next expected monthly bill
- Credit balance
- Invoice history
- Payment history
- Renewal/expiry dates
- Service status changes caused by billing

Managers receive the same operational view for assigned cities with sensitive fields masked.

## 11. Customer App requirements

Add/update screens for:

- Billing summary
- Open invoice detail with line items
- Invoice history
- Payment history
- Credit/advance balance
- Select demo payment method
- Confirmation modal before payment
- Demo payment result screen

The confirmation must clearly show:

```text
Invoice number
Package charge
Discount
Add-on charges
Installation fee
Credit applied
Total payable
Selected payment method
```

After confirmation:

- Show `Payment initiated` immediately.
- Show pending/success/failed result from Billing Service.
- Refresh invoice, credit, customer status, and expiry.
- Never mark an invoice paid only because the mobile client says payment succeeded.

## 12. Notifications

Apply the Prisma schema with `npm run prisma:push` before starting a local Billing Service with the email queue. Configure `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS`, and `MAIL_FROM` for the SMTP sender.

- Billing saves email notifications to MySQL and a background worker sends them, even when recurring billing jobs are disabled.
- The delivery log shows queued, sent, and failed messages. Temporary SMTP errors are retried, and sender rate limits defer pending mail by 65 minutes. Queued email addresses and message bodies are cleared on delivery or final failure.

Required notification events:

- Invoice issued
- Due in 3 days
- Due today
- Overdue
- Payment succeeded
- Payment failed
- Service suspended
- Service activated

## 13. Reports

Required filters:

- Date range
- City
- Invoice status
- Payment method
- Package

Required report values:

- Invoice count and value
- Collected amount
- Outstanding amount
- Overdue amount
- Collection rate
- Paid/unpaid/partial customers
- Advance credit total
- Payment method totals

Return JSON first. CSV export is desirable for the FYP but must respect role and city restrictions.

## 14. Scheduled jobs

Jobs must also be callable manually by Super Admin for demonstration.

```text
Monthly invoice generation: 1st day of month, 00:10 Asia/Karachi
Overdue update: daily, 00:30 Asia/Karachi
Status enforcement: daily, 01:00 Asia/Karachi
Due reminders: daily, 09:00 Asia/Karachi
Retry failed service actions/outbox: every 5 minutes
```

Use `Asia/Karachi` explicitly. Store timestamps in UTC and format them for the user at the UI boundary.

## 15. Environment variables

Create `.env.example` without real secrets:

```env
PORT=3002
DATABASE_URL="mysql://root:replace-with-local-db-password@127.0.0.1:3306/isp_billing"
CUSTOMER_SERVICE_URL="http://127.0.0.1:3000"
ADMIN_SERVICE_URL="http://127.0.0.1:3001"
INTERNAL_SERVICE_SECRET="same-long-secret-used-by-the-other-services"
DEMO_GATEWAY_SECRET="replace-with-a-long-random-demo-secret"
APP_TIMEZONE="Asia/Karachi"
ENABLE_BILLING_JOBS="true"
DEMO_MODE="true"
MAIL_HOST="smtp.gmail.com"
MAIL_PORT="587"
MAIL_USER=""
MAIL_PASS=""
MAIL_FROM="WANCOM Billing <billing@wancom.pk>"
```

Validate all variables at startup. The server must fail clearly when a required secret is missing or too short.

## 16. Implementation phases

### Phase 1 — Service foundation

- Express app, environment validation, Prisma, logging, health endpoint, error handling.
- Create `isp_billing`, Prisma schema, SQL export, seed data.

### Phase 2 — Customer integration

- Internal customer billing snapshot and status endpoints.
- Billing profile sync.
- Service-secret authentication and request IDs.

### Phase 3 — Invoice engine

- Invoice/item generation.
- Discount/add-on/installation rules.
- Due dates, expiry mapping, repeat-safe monthly generation.

### Phase 4 — Demo payments and advance credit

- Payment initiation, signed demo webhook, idempotency.
- Allocation to invoices.
- Advance credit ledger.
- Payment/transaction history.

### Phase 5 — Status automation and notifications

- Paid activation, overdue/grace suspension, retry queue.
- Email and demo SMS logs.

### Phase 6 — Admin integration

- Admin Service proxy routes.
- Role/city restrictions and masking.
- Admin Portal billing dashboard, invoices, payments, reports, customer billing history.

### Phase 7 — Customer App integration

- Billing screens, confirmation flow, demo checkout, histories and live refresh.

### Phase 8 — Testing and documentation

- Unit, integration, authorization, idempotency, retry, and end-to-end tests.
- Run instructions and demo script.

## 17. Minimum seed/demo data

Use existing 150 customers from Customer Service; do not duplicate customer passwords.

Seed Billing Service with a safe subset of demo invoices/payments only after resolving existing customer IDs through Customer Service:

- Paid, overdue, partial, and issued invoices across all three cities.
- At least one advance-payment credit.
- Payments using each demo method.
- One failed payment and one pending payment.
- Notification logs with clear demo labels.

Seed must be repeatable and must not delete live/customer-service records.

## 18. Required tests

### Calculation tests

- Package + add-ons − discount.
- Existing subscriber installation fee is zero.
- New connection installation fee is charged only when explicitly authorized.
- Fixed and percentage discounts.
- Advance credit fully and partially covering an invoice.
- Partial and full payment allocation.

### Safety tests

- Duplicate monthly job does not create duplicate invoice.
- Duplicate webhook/idempotency key does not double-charge.
- Failed Customer Service status call is retried and audited.
- Pending/failed payment never activates service.
- Client cannot mark its own payment successful.

### Authorization tests

- Super Admin and Admin can access all-city operational billing data.
- Manager sees only assigned cities.
- Manager receives masked sensitive fields.
- Manager cannot use privileged adjustment/report endpoints.
- Customer can access only their own invoices and payments.

### End-to-end test

```text
Generate invoice
→ Customer App displays exact line items
→ Customer confirms demo payment
→ Signed demo result succeeds
→ Payment and transaction logs are created once
→ Invoice becomes paid
→ Customer Service activates/renews customer
→ Customer App displays paid/new expiry
→ Admin Portal displays payment and report totals
→ Notification log is created
```

## 19. Acceptance criteria

The work is complete only when all of the following are true:

- Billing Service runs independently on port 3002 with its own MySQL database.
- No service reads another service's database directly.
- Monthly invoice generation is automatic and repeat-safe.
- Invoice line items explain every rupee charged.
- Existing subscriber installation fee is zero.
- Approved add-ons and discounts appear correctly in the next invoice.
- Advance payment creates auditable credit and is applied correctly.
- Demo payment supports pending/success/failure without storing sensitive payment data.
- Successful payment activates/renews service; unpaid overdue accounts suspend after grace.
- Admin/Super Admin see complete safe billing detail.
- Managers see city-scoped, masked billing detail.
- Customer sees their own invoices, payment history, credit, due amount, and next bill.
- Admin reports match invoice/payment data.
- Email/demo SMS notification events are logged.
- Automated tests and one complete end-to-end demo pass.
- Existing Customer Service, Admin Service, Customer App, and Admin Portal behavior remains working.

## 20. Local run target

The final system should run in separate terminals:

```bash
# Terminal 1
cd customer-service && npm run start:dev

# Terminal 2
cd admin-service && npm run dev

# Terminal 3
cd billing-service && npm run dev

# Terminal 4
cd admin-portal && npm run dev

# Terminal 5 (Android USB)
adb reverse tcp:3000 tcp:3000
adb reverse tcp:8081 tcp:8081
cd customer-app && npm start
```

Billing Service port `3002` does not need to be exposed to the Android app when Customer Service provides the required proxy endpoints.

## 21. Implementation status (verified)

Billing Service is implemented in this directory and integrated with Customer Service, Admin Service, Admin Portal, and Customer App.

### Final endpoints

**Billing Service (`:3002`)**

| Method | Path | Auth |
|---|---|---|
| GET | `/health` | public |
| GET/POST | `/internal/invoices…` | `x-service-secret` + actor headers |
| GET/POST | `/internal/payments…` | `x-service-secret` + actor headers |
| GET | `/internal/reports/dashboard` | service secret + actor |
| GET | `/internal/reports/payment-status` | Admin/Super Admin actor |
| POST | `/internal/jobs/*` | Admin/Super Admin actor |
| POST | `/internal/demo-gateway/webhook` | HMAC `x-demo-signature` |

**Customer Service proxies**

- `GET /api/customer/me/bill` (Billing-backed with local estimate fallback)
- `GET /api/customer/me/invoices`, `…/invoices/:id`
- `GET /api/customer/me/billing-summary`
- `GET /api/customer/me/payments`, `…/credit`
- `POST /api/customer/me/payments`, `…/payments/:id/demo-result`, `…/advance-payments`
- Internal: `GET /internal/billing/customers/:id/billing-snapshot`, `PATCH …/service-status`, `POST …/renewal-applied`

**Admin Service proxies (`/api/billing/*`)**

- dashboard, invoices, payments, reports, cash entry, credit adjustment, job triggers, customer billing history

### Commands

```bash
# Create DB once
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS isp_billing;"

cd billing-service
cp .env.example .env   # then set secrets to match other services
npm install
npx prisma db push
npm run dev            # port 3002
npm test
```

### Local test configuration

See [the overall guide](../overall.md) for local environment variables and account setup.

### Verified test results

- Unit/integration: `npm test` → **10/10 passing** (money math, installation fee rules, HMAC forge rejection, role masking, live e2e payment → paid invoice → activation retry, idempotent webhook).
- Manual e2e: customer `khi.paid.04` paid invoice `WCM-2026-000004` via JazzCash demo; unsigned success rejected (`INVALID_SIGNATURE`); signed success activated service; Admin dashboard totals updated.
- Manager city scope: Islamabad-only invoices; payment-status report returns **403**.
- Admin Portal (Playwright): `/billing`, invoices, payments, reports, invoice detail, customer billing history, cash form, mobile viewport — all rendered with live Rs totals and no page errors.
- Seed: 12 customer billing profiles across Karachi/Islamabad/Rawalpindi with paid/partial/issued/overdue mix, advance credit, failed/pending payments, demo notification logs.

### Demo script

1. Start Customer `:3000`, Admin `:3001`, Billing `:3002`, Admin Portal `:5173`.
2. Super Admin → Billing → **Generate monthly invoices**.
3. Customer app / API → open Pay Bill → choose demo method → confirm success.
4. Confirm invoice `paid`, customer `active`, Admin Billing dashboard and reports refresh.
5. Manager login → only assigned-city billing rows; reports blocked.

## 22. Instructions for the next coding agent

1. Read `/AI_HANDOFF.md`, this file, and the existing Prisma schemas before editing.
2. Preserve existing customer data and user changes.
3. Keep Billing in JavaScript/Express; do not merge billing tables into `isp_customer` / `isp_admin`.
4. Keep gateway mode clearly labelled as demo.
5. Never store real payment credentials or claim demo SMS/payment is real.
6. Verify every role and city restriction on the backend after auth changes.
7. Re-run `npm test` in `billing-service` and one full pay-bill demo after schema changes.
