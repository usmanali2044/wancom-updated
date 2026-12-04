# WANCOM ISP Platform

**Final Year Project:** AI-Driven ISP Management and Automation Portal

**Service footprint:** Islamabad, Rawalpindi and Karachi

**Audience:** Developers, FYP evaluators and AI coding assistants continuing the project

Start here for the current architecture, the customer and staff workflows, and local setup. The source files and database schemas linked below are the reference for implementation details.

## 1. What the platform does

WANCOM brings public connection applications, subscriber management, billing, network access and support into one ISP workflow. Applicants use the public website. Subscribers use the Android app for account, package, bill and support features. Staff use the web portal. The same web application has separate dealer and technician experiences.

The AI currently appears in two places. The sentiment service evaluates written feedback with local ONNX models. The support chat uses a configured model endpoint to classify complaints and guide troubleshooting. The application controls ticket creation, dispatch and technician selection.

## 2. Architecture and ownership

```mermaid
flowchart LR
  WEB["Public website and staff portal"] --> ADMIN["Admin API · Express"]
  APP["Android app · Expo"] --> CUSTOMER["Customer API · NestJS"]
  ADMIN --> CUSTOMER
  ADMIN --> BILLING["Billing API · Express"]
  CUSTOMER <--> BILLING
  CUSTOMER --> ADMIN
  CUSTOMER --> SENTIMENT["Sentiment · FastAPI and ONNX"]
  CUSTOMER --> TRIAGE["Configured support inference endpoint"]
  RADIUS["FreeRADIUS · PPPoE / MikroTik"] --> CUSTOMER
  STRIPE["Stripe test webhook"] --> BILLING
  ADMIN --> ADB[("Admin MySQL")]
  CUSTOMER --> CDB[("Customer MySQL")]
  BILLING --> BDB[("Billing MySQL")]
```

| Component | Default local address | Owns |
| --- | --- | --- |
| [Admin Portal](admin-portal/) | `http://localhost:5173` | Public signup and staff, manager, technician and dealer interfaces. React, Vite, TanStack Query and Zustand. |
| [Customer App](customer-app/) | Metro `8081` | Customer screens and checkout return. Expo and React Native, with the app shell in `App.tsx`. |
| [Admin Service](admin-service/) | `http://localhost:3001` | Staff credentials and permissions, locations, coverage, branches, dealer operations, technician profiles and field jobs, OLT inventory and audits. |
| [Customer Service](customer-service/) | `http://localhost:3000` | Account credentials and PII, applications, packages and add-ons, subscriptions, usage and network profiles, feedback and support tickets. |
| [Billing Service](billing-service/) | `http://localhost:3002` | Billing profiles, invoices, payments, credits, reminders, schedules and service actions. |
| [Sentiment Service](sentiment-service/) | `http://localhost:8000` | Text preprocessing, model inference, sentiment and topic scores. |

Each backend owns its MySQL schema. Cross-service operations use internal HTTP APIs and a server-side shared secret. The portal calls Admin Service. Android calls Customer Service and opens public signup or hosted checkout in a browser.

## 3. Core workflows

### Direct signup and first payment

1. Admin enables a package in **Package Engine**.
2. Admin creates or selects a location under **Locations** and saves an open coverage area with a centre pin and radius. Saving the first area creates the location's WANCOM branch.
3. The customer opens `/apply`, picks the area and package, then submits their contact information, CNIC, installation address and pin. The server checks availability, the pin, field formats and duplicate submissions. The customer receives a reference and the service attempts a receipt email.
4. Admin reviews the request in **Connection Requests**. Admin can assign a manager later from **Managers**. The manager can see existing requests for the assigned branch. Dealer accounts and dealer areas have their own operational scope.
5. Approval creates a suspended customer. Staff record installation and issue the first invoice. Marking installation complete sends the app username and a one-time, 24-hour password setup link when mail and the public portal URL are configured. The setup page posts through its own origin's `/api` proxy, including during USB phone testing. Staff can resend for installed customers who still need to set a password. PPPoE settings are managed separately from the customer record and do not block onboarding. The app's recovery flow remains available.
6. Full settlement of the first invoice activates service. A local staff collection can exercise the flow. Configured Stripe test checkout uses a signed webhook to confirm payment. The `wancom://payments/return` link brings the subscriber back to Android to refresh invoice status.

Key code: [Public and staff connection routes](admin-service/src/modules/connections/connections.routes.js), [coverage settings](admin-service/src/modules/locations/location.routes.js), [request lifecycle](customer-service/src/connections/connections.service.ts), [payment logic](billing-service/src/modules/payments/payments.service.js).

### Monthly billing, packages and network access

- **Wholesale dealer billing:** Super Admin sets the PKR/Mbps rate under **Dealers**. The Dealer Owner signs in through `/dealer/login`, requests any whole Mbps capacity and sees its quoted monthly cost. Admin or Super Admin reviews requests on the dealer profile. First approval bills the current month in full. Later approvals start the following month. Monthly bills retain the approved request's rate, and payments update a bill after verification. The dealer can download its bill as a PDF. Apply `admin-service/prisma/manual-migrations/dealer_bandwidth_billing.sql` once when upgrading an existing Admin database that predates this feature, then regenerate Prisma Client.
- Billing uses the subscriber's package, applicable add-ons and discounts when generating invoice items. It tracks due dates, credits, advance payments, payment history and notifications. Billing actions update access through Customer Service.
- Package changes and add-on requests have staff approval flows. Catalog retirement closes enrollment in the package while existing subscribers retain it. A retirement email explains the effect of switching packages.
- Customer Service owns the PPPoE credentials and access decision. FreeRADIUS calls the internal authorization and accounting endpoints. App and PPPoE credentials have separate roles. Active access and package settings determine the returned rate policy.

Key code: [Package engine](admin-service/src/modules/package-engine/), [network integration](customer-service/src/network/), [billing implementation](billing-service/src/modules/), [native PPPoE lab](deploy/freeradius/README.md).

### Support, technicians and sentiment

1. Android **Support** creates a numbered ticket and conversation. The model adapter can classify English or Roman Urdu complaints into network issues, billing/pricing issues and general service queries. When inference is unavailable, customers can still create tickets and request support.
2. A visit can enter the dispatch queue. Technician assignment checks service area, needed skill, availability and daily capacity. Staff can assign installation, maintenance and repair work manually.
3. Technicians sign in through the staff portal and use **My field jobs** to start and complete jobs. Staff reply in the ticket queue. Customers see ticket progress, can confirm resolution and can submit a rating.
4. Separately, customer feedback can be scored for positive, neutral or negative sentiment and tagged by topic. Staff can inspect the result and prioritize feedback.

Key code: [Customer support and inference adapter](customer-service/src/support/), [technician operations](admin-service/src/modules/technicians/), [sentiment service](sentiment-service/predict_onnx.py), [support acceptance checks](docs/technician-support.md).

### Authentication and access

- Staff use `/login` and dealers use `/dealer/login`. Staff and dealer login endpoints enforce their portal context. Browser access JWTs are kept in memory. Refresh sessions use a rotating HTTP-only cookie.
- Admin and Super Admin manage setup. Branch managers are limited to their assigned branch and active location. Dealer-scoped accounts are bound to their dealer. Technicians see their assigned field jobs. Backend permissions enforce access.
- The app uses Customer Service authentication and its own JWT/session lifecycle. Apply credential checks at the API even when the UI hides restricted controls.

Key code: [Staff auth](admin-service/src/modules/auth/), [role middleware](admin-service/src/middleware/auth.js), [Customer auth](customer-service/src/auth/).

## 4. Local start without Docker

### Install and configure once

Install MySQL, Node.js with npm, and Python 3 with venv. For Android USB, use the Android SDK, ADB, and JDK 17. Run the commands from the repository root.

```sh
for app in customer-service admin-service billing-service admin-portal customer-app; do
  (cd "$app" && npm ci) || break
done

cp -n customer-service/.env.example customer-service/.env
cp -n admin-service/.env.example admin-service/.env
cp -n billing-service/.env.example billing-service/.env
cp -n admin-portal/.env.example admin-portal/.env
```

Create three empty schemas in your running MySQL instance.

```sql
CREATE DATABASE isp_customer CHARACTER SET utf8mb4;
CREATE DATABASE isp_admin CHARACTER SET utf8mb4;
CREATE DATABASE isp_billing CHARACTER SET utf8mb4;
```

Set the database URL for each backend to its own schema. Set a newly generated `INTERNAL_SERVICE_SECRET` with the same value in all three. Set separate secrets for Customer JWTs, Admin access JWTs and Admin refresh JWTs. Billing also requires a local `DEMO_GATEWAY_SECRET`. Keep `DEMO_MODE=false` for regular testing. Keep server secrets in the backend environments. Use the same hostname in the portal origin and API URL, such as `localhost`. Configure the optional service URLs and integration variables in the table below.

```sh
(cd customer-service && npx prisma db push)
npm --prefix admin-service run prisma:push
npm --prefix billing-service run prisma:push
```

Set a distinct `CNIC_ENCRYPTION_KEY` in each of the Customer and Admin Service environments. Generate each 32-byte hex key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep the keys outside Git and retain them with database backups. For Docker Compose, set `CUSTOMER_CNIC_ENCRYPTION_KEY` and `ADMIN_CNIC_ENCRYPTION_KEY`.

To upgrade an existing database, stop both services, apply their schema changes, and run these backfills before restarting. Repeat runs are safe.

```sh
(cd customer-service && node -r ts-node/register src/privacy/backfill-cnic.ts)
(cd admin-service && node prisma/backfill-cnic.js)
```

CNIC searches use the full 13 digits, with or without hyphens.

For an existing database upgrade, after applying the customer schema and generating Prisma Client, run `node -r ts-node/register src/auth/backfill-customer-usernames.ts` from Customer Service. It derives app usernames for customers with email, reports conflicts for staff review, and keeps existing PPPoE usernames.

For the first Admin account, put your own `SUPER_ADMIN_EMAIL` and a strong new `SUPER_ADMIN_PASSWORD` in the Admin Service environment, then run `npm --prefix admin-service run seed`. This bootstraps an empty staff table. Create actual packages, coverage and staff through the portal. For an existing DB, review [Admin migrations](admin-service/prisma/manual-migrations/) and [Customer migrations](customer-service/prisma/migrations/) before applying schema changes.

### Run each component in its own terminal

| Terminal | Command from the repository root |
| --- | --- |
| MySQL | Start your local MySQL instance and confirm it accepts connections on the port in your DB URLs. |
| Sentiment | `cd sentiment-service`, then run the commands below. |
| Customer | `npm --prefix customer-service run start:dev` |
| Admin | `npm --prefix admin-service run dev` |
| Billing | `npm --prefix billing-service run dev` |
| Web portal | `npm --prefix admin-portal run dev -- --host 127.0.0.1 --port 5173` |
| Android Metro | `cd customer-app && npm start -- --host localhost --port 8081` |

For Sentiment, set `SENTIMENT_SERVICE_SECRET` to the value configured in Customer Service. The value must be available to the Python process. Use the virtual environment's executable directly.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn server:app --host 127.0.0.1 --port 8000
```

### Android USB and local URLs

From `customer-app/`, set these values in your local `.env`.

```dotenv
EXPO_PUBLIC_API_URL=http://localhost:3000
EXPO_PUBLIC_CONNECTIONS_URL=http://localhost:5173/apply
```

```sh
adb devices
adb reverse tcp:3000 tcp:3000
adb reverse tcp:3001 tcp:3001
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8081 tcp:8081
npm run android
```

Use `npm run android` to install the development build the first time or after native changes. For JS/TS changes, run Metro and open the installed app. If testing a loopback Stripe return URL on the phone, reverse the Billing port too. Substitute your configured ports consistently if they differ from the defaults.

### Integrations and environment

| Integration | Server configuration and dependency |
| --- | --- |
| Internal APIs | Match `INTERNAL_SERVICE_SECRET` in all three APIs. Confirm `CUSTOMER_SERVICE_URL`, `ADMIN_SERVICE_URL`, and `BILLING_SERVICE_URL` resolve to the intended local services where used. |
| Sentiment | Point Customer Service's `SENTIMENT_SERVICE_URL` at FastAPI, and set matching `SENTIMENT_SERVICE_SECRET` values. |
| SMTP | Set `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS` and `MAIL_FROM` on the services sending mail. Confirm delivery using a controlled mailbox. Set Customer Service’s `PASSWORD_SETUP_PUBLIC_URL` to the deployed HTTPS portal origin. Use `http://localhost:5173` for laptop or USB development only. |
| Stripe | Billing uses `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_CHECKOUT_RETURN_URL` together. Forward test webhooks to `http://127.0.0.1:3002/webhooks/stripe` using Stripe CLI. |
| FreeRADIUS | Configure `RADIUS_BRIDGE_SECRET` and `RADIUS_SHARED_SECRET` for the native lab. Use [FreeRADIUS instructions](deploy/freeradius/README.md) for router and accounting setup. |
| Support AI | Configure `TRIAGE_ENDPOINT_URL`, `TRIAGE_MODEL` and optionally `TRIAGE_HF_TOKEN` in Customer Service. Inference depends on the configured provider. |
| Maps | Leaflet uses OpenStreetMap by default. The portal accepts an optional browser key in `VITE_MAPTILER_KEY`. |

## 5. Verification and FYP scope

```sh
curl -fsS http://localhost:3000/health
curl -fsS http://localhost:3001/health
curl -fsS http://localhost:3002/health
curl -fsS http://localhost:8000/health
npm --prefix admin-service test
npm --prefix customer-service test -- --runInBand
npm --prefix billing-service test
npm --prefix admin-portal run build
(cd customer-app && npx tsc --noEmit)
```

| Module | Current implementation and verification boundary |
| --- | --- |
| 6.1 Auth and authorization | Staff roles, separate portal contexts, session handling and backend scopes. Test Admin, dealer and manager access separately. |
| 6.2 Customers | Profiles, contact and CNIC, package assignment, status, history, usage and onboarding. Real session usage depends on RADIUS accounting. |
| 6.3 Packages and add-ons | Catalog, pricing, retirement, approvals, add-ons and discounts. Verify lifecycle changes using a dedicated subscriber. |
| 6.4 Billing and payments | Invoices, offline collection, Stripe sandbox integration, advance credit, payment status and email. Stripe and SMTP need separate live integration tests with configured credentials. SMS delivery needs a provider. |
| 6.5 Network provisioning | PPPoE profile, MAC binding, static IP and session/accounting endpoints. Test actual PPPoE and device behavior with the router and client. |
| 6.6 Branch and area operations | Direct location-to-branch coverage, manager assignments and scoped operations. Dealer operations have separate ownership. |
| 6.7 Technician workflow | Profiles, skills, coverage, job assignment, activity and completion. Validate workflow with distinct staff and technician accounts. |
| 6.8 Reports and dashboard | Admin and branch views, revenue, invoice and expiry data. Useful totals require activity in the running databases. |
| 6.9 AI complaint handling | Android chat, classification, ticketing, dispatch and status. Provider availability and labeled evaluation data determine model quality. |
| 6.10 Sentiment analysis | Local ONNX sentiment and topic scoring for written feedback. Validate with representative labeled text before drawing accuracy conclusions. |
| 6.11 Abnormal peak detection | The application has network accounting and usage data. A trained live peak detection and alerts pipeline is still outstanding. |
| CDN research | Location classification and cache-planning experiments are separate research prototypes. The portal has no production CDN placement or verified savings estimates. |

To verify direct signup, create an area with a test pin, reject an outside pin and a duplicate, then approve the valid request. Confirm the manager can see only their branch. Record installation, issue the upfront invoice, and check customer activation before and after full settlement. PPPoE provisioning is separate: configure it from the customer record when testing actual RADIUS network access.

## 6. Continuing development

- Route entry points: [web routes](admin-portal/src/app/router.jsx), [Admin API](admin-service/src/app.js), [Customer modules](customer-service/src/app.module.ts), [Billing API](billing-service/src/app.js) and [Android app shell](customer-app/App.tsx).
- Research: the [CDN notebook](cache/cdn_location_prediction_crispdm.ipynb) can generate its synthetic input. The [planner preview](output/visualizations/cdn-demand-planner-preview.html) is a standalone demonstration.
- Data contracts: [Admin schema](admin-service/prisma/schema.prisma), [Customer schema](customer-service/prisma/schema.prisma), [Billing schema](billing-service/prisma/schema.prisma).
- Preserve branch and dealer scoping, first-payment activation, and the boundary between browser/mobile clients and internal APIs. Check retry behavior for changes that affect submissions, payment settlement or provisioning.
- Use separate local test schemas and test accounts for manual checks. Keep subscriber records, IPDR data, account credentials, signing material and environment overrides outside Git.
