# WANCOM Admin Service

JavaScript + Express + Prisma backend for WANCOM staff, dealer administration, network operations and system configuration.

Implemented roles: `super_admin`, `admin`, `manager`, `finance`, `noc`, `support`, `technician`, `dealer_owner`, `dealer_admin`, `billing_staff`, `support_staff`, and `field_agent`.

Access is enforced in both the API and React router. Dealer roles see only their assigned dealer's customers, feedback and billing records; managers retain location-scoped access. Super Admin can apply per-user permission overrides.

Implemented modules include staff/permissions, dealers/branches/areas, dealer-to-ISP payment verification, customer operations, billing proxies, OLT inventory, technician jobs, audit logs, and system configuration. Package and add-on behavior remains owned by Customer Service.

## Setup

1. Create the `isp_admin` MySQL database.
2. Copy `.env.example` to `.env` and enter local secrets. URL-encode special password characters.
3. Use the same `INTERNAL_SERVICE_SECRET` in this service and `customer-service/.env`.
4. Run `npm install`, `npm run prisma:generate`, and `npm run prisma:push`. To bootstrap an empty staff database, set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` before running `npm run seed`.
5. Start Customer Service on port 3000 and Billing Service on port 3002, then run `npm run dev` here on port 3001.

Customer writes are performed through protected Customer Service HTTP endpoints and billing operations are proxied to Billing Service. No service writes directly into another service's database.

## Manager welcome emails

Creating an active manager sends a branded HTML and plain-text email containing
their username (or email if no username was entered), password, assigned location
and staff portal link. Delivery is attempted after the account transaction commits.
The API returns `welcomeEmail.status`; the portal distinguishes successful account
creation from an email failure, so staff do not accidentally recreate an account.
No plaintext manager password is persisted for email delivery or returned by this API.

Set `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS` and `MAIL_FROM` in the Admin
environment. Namecheap Private Email uses `mail.privateemail.com` with port 465
(implicit TLS) or 587 (STARTTLS). Set `STAFF_PORTAL_URL` to the portal's HTTPS URL
for remote recipients, or `http://localhost:5173` for local testing. A mailbox login
in a browser is separate from this backend SMTP configuration. Existing Customer
and Billing mail features use their own environments, configured with the same
mailbox on this local setup.

## Coverage location search

The coverage editor includes explicit location search by area, sector or landmark.
The authenticated `GET /api/locations/search?q=...&city=...` endpoint requires
location management permission. It uses Photon with Pakistan filtering and city
bias, a bounded five-minute cache, request throttling and an eight-second timeout.
The optional `PHOTON_SEARCH_URL` environment setting selects another
Photon-compatible service; the default is `https://photon.komoot.io/api/`.
Search requires internet access; map selection and coordinate entry remain available
if the provider is unavailable. No database changes are required.

## Direct online connections

Create an active package, then open **Locations → Manage coverage** to add an area with a map pin and radius. Saving the first area creates the location’s WANCOM branch. Active locations with open coverage appear in public signup. Admins can review applications immediately. Assign a manager later in **Managers** to give them access to that branch’s queue.

For an existing database, apply `prisma/manual-migrations/direct_location_coverage.sql` to the Admin schema before starting the updated service. Deploy `20261203000000_direct_connection_requests` to the Customer schema. For a lab managed with `prisma db push`, apply that migration’s SQL to the Customer schema once.
