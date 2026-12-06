# FYP.V3 — WANCOM setup guide

## Install and clone

Install Git, Node.js 24 LTS, MySQL 8 with its CLI, and Python 3.12. For Android, install JDK 17, Android Studio Platform Tools, Android SDK 36, and NDK 27.1.12297006. Set JAVA_HOME and ANDROID_HOME to your installs and put platform-tools on PATH.

Run from Windows PowerShell:

```powershell
git clone https://github.com/Ahmadhassan0311/FYP.V3.git
cd FYP.V3
foreach ($service in 'admin-service','customer-service','billing-service','admin-portal','customer-app') {
  npm.cmd --prefix $service ci
  if ($LASTEXITCODE -ne 0) { throw "Install failed in $service" }
}
foreach ($service in 'admin-service','customer-service','billing-service','admin-portal','sentiment-service') {
  if (!(Test-Path "$service/.env")) { Copy-Item "$service/.env.example" "$service/.env" }
}
```

On macOS/Linux use npm instead of npm.cmd and copy each template in the corresponding directory.

## Local configuration

| Environment file | Set these values |
| --- | --- |
| admin-service/.env | MySQL URL for isp_admin. Set SUPER_ADMIN_EMAIL and a private SUPER_ADMIN_PASSWORD of at least 16 characters and at most 72 UTF-8 bytes. Set distinct JWT_ACCESS_SECRET and JWT_REFRESH_SECRET, shared INTERNAL_SERVICE_SECRET, and CNIC_ENCRYPTION_KEY. Keep ADMIN_PORTAL_ORIGIN and STAFF_PORTAL_URL at http://localhost:5173 for local testing. |
| customer-service/.env | MySQL URL for isp_customer, JWT_SECRET with at least 32 bytes, matching INTERNAL_SERVICE_SECRET, its own CNIC_ENCRYPTION_KEY, and PASSWORD_SETUP_PUBLIC_URL=http://localhost:5173. Use the same SENTIMENT_SERVICE_SECRET here and in the Sentiment API. |
| billing-service/.env | MySQL URL for isp_billing, matching INTERNAL_SERVICE_SECRET, and a fresh DEMO_GATEWAY_SECRET. Keep NODE_ENV=development for Safepay sandbox. Set APP_TIMEZONE=Asia/Karachi. |
| admin-portal/.env | Keep VITE_ADMIN_API_URL=http://localhost:3001/api and ADMIN_SERVICE_PROXY_TARGET=http://127.0.0.1:3001. Open the website on localhost consistently. |
| sentiment-service/.env | SENTIMENT_SERVICE_SECRET must match Customer API. |

Database URL format is `mysql://USER:URL_ENCODED_PASSWORD@127.0.0.1:3306/DATABASE`. Use your actual MySQL port. For fresh keys generate a separate value via `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. CNIC keys require 64 hex characters. The three services share one INTERNAL_SERVICE_SECRET.

## MySQL and first login

Start MySQL. From the repo root, create clean development schemas using a MySQL account with database creation rights:

```powershell
mysql.exe -h 127.0.0.1 -P 3306 -u root -p -e "source deploy/mysql-init.sql"
foreach ($service in 'admin-service','customer-service','billing-service') {
  Push-Location $service
  try {
    npx.cmd prisma db push
    if ($LASTEXITCODE -ne 0) { throw "Schema setup failed in $service" }
  } finally { Pop-Location }
}
npm.cmd --prefix customer-service run prisma:seed
npm.cmd --prefix admin-service run seed
```

The seeds create sample packages and add-ons plus the first Super Admin. For matching existing data, privately obtain an authorized dump of all three schemas and the original CNIC keys. Restore into a separate development server and back up before schema updates. When the earlier schema is already present, [this incremental V3 migration](customer-service/prisma/migrations/20261205000000_customer_service_features/migration.sql) adds the shift and notice tables. Use the incremental SQL or Prisma schema sync for those tables. Run Prisma generate after applying SQL. See [usman2.md](usman2.md) for restore details. This repository includes schemas and seeds. Real databases and credentials are exchanged privately.

## Start services in separate terminals

Run commands from the repo root unless stated otherwise.

| Service | Command | Local URL |
| --- | --- | --- |
| Customer | `npm.cmd --prefix customer-service run start:dev` | `http://localhost:3000/health` |
| Admin | `npm.cmd --prefix admin-service run dev` | `http://localhost:3001/health` |
| Billing | `npm.cmd --prefix billing-service start` | `http://localhost:3002/health` |
| Website and portals | `npm.cmd --prefix admin-portal run dev -- --host 127.0.0.1` | `http://localhost:5173` |
| Sentiment | See Python commands below | `http://127.0.0.1:8000/health` |

```powershell
cd sentiment-service
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn server:app --env-file .env --host 127.0.0.1 --port 8000
```

On macOS/Linux use python3 to create the virtual environment and .venv/bin/python to run it. The prepared Mac launcher is covered in [RUN-LOCAL.md](RUN-LOCAL.md).

Open [staff login](http://localhost:5173/login), [dealer login](http://localhost:5173/dealer/login) or the [public application](http://localhost:5173/apply). Sign in as the seeded Super Admin, create locations and coverage areas, and assign branch managers. Create dealers in **Dealers**. Customer accounts and initial bills are created through the connection workflow.

## Android

Create customer-app/.env for a USB phone:

```dotenv
EXPO_PUBLIC_API_URL=http://localhost:3000
EXPO_PUBLIC_CONNECTIONS_URL=http://localhost:5173/apply
```

An Android emulator uses 10.0.2.2 instead of localhost. Unlock the USB phone, enable USB debugging, and accept the authorization prompt. Run:

```powershell
adb devices
foreach ($port in 3000,3002,5173,8081) { adb reverse "tcp:$port" "tcp:$port" }
cd customer-app
$env:NODE_OPTIONS = '--dns-result-order=ipv4first'
npm.cmd start -- --host localhost --port 8081
```

While Metro runs, use another terminal in customer-app for the first install or a native dependency change:

```powershell
npx.cmd expo run:android --no-bundler
adb shell am start -a android.intent.action.VIEW -d 'exp+customer-app://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081' pk.isp.customer
```

Keep Metro and the APIs running. Reapply USB forwarding after reconnecting the phone. If Android reports a signing mismatch, use a matching key or back up app data before replacing the installed app. Sign in with the username in the welcome email and the password set by the customer.

## Email and Safepay sandbox

- Set MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASS and MAIL_FROM in the services sending mail. Namecheap Private Email uses mail.privateemail.com port 465. Set PASSWORD_SETUP_PUBLIC_URL to a reachable HTTPS portal origin for real customer emails.
- In billing-service/.env set SAFEPAY_SANDBOX_PUBLIC_KEY and SAFEPAY_SANDBOX_SECRET from the private sandbox dashboard. Keep NODE_ENV=development and leave SAFEPAY_SANDBOX_INVOICE_ID unset for regular sandbox testing. Restart Billing, open an unpaid customer invoice and select **Pay with Safepay (Test Mode)**. Use a Safepay test card.
- For the built-in demo gateway, set Billing DEMO_MODE=true and configure the same DEMO_GATEWAY_SECRET in Billing and Customer API. Keep SMTP and payment credentials inside ignored environment files.

## Demo and checks

| Feature | Entry point |
| --- | --- |
| Connection shift | App **More → Request Shift**. Admin assigns a branch, and that branch's manager accepts, inspects, schedules, and completes the move. Check the timeline in the app. |
| Area notices | **Area Service Status**. Admin selects any branch or area, and each manager selects an area in their branch. Android notifications appear while the app is running and permission is allowed. The customer notice disappears on resolve. Closed-app delivery requires a separate push setup. |
| Bill and receipt | App **Bills and payments**. Save invoices and confirmed receipts as PDFs and reopen them offline. |
| Room check | App **Speed → Open room check**. Run a router reading, a room reading and a retest for a before/after comparison. Tests use the existing Cloudflare download endpoint and results stay on the device. |

```powershell
npm.cmd --prefix admin-portal run build
npm.cmd --prefix customer-service test -- --runInBand
npm.cmd --prefix customer-service run test:integration
cd customer-app
npm.cmd run lint
npx.cmd tsc --noEmit
```

Point the integration tests at a V3 development or test database. For optional RADIUS and dealer modules, see [overall.md](overall.md), [usman2.md](usman2.md) and the [FreeRADIUS lab](deploy/freeradius/README.md).
