# WANCOM Developer Handoff

This guide sets up the WANCOM public website, staff portal, Android app, billing, Safepay sandbox and sentiment service on Windows. Run PowerShell commands from the repository root unless the guide specifies another directory.

## Start here if you received the database package

Extract `wancom-handoff.zip` to a private folder outside Git. The archive includes this guide, `wancom-database.sql` and `wancom-private.json`. The SQL snapshot includes all three WANCOM databases and their current branches, customers, invoices and payment history. The private JSON contains the matching CNIC keys and the existing Safepay **Test Mode** merchant keys. Share the archive privately with your project teammate.

Get the handoff source in step 1, install dependencies in step 2 and follow **Restoring the supplied demo snapshot** in step 3. Then continue with steps 4–7.

## 1. Get the current project

Ask Usman for the handoff branch or an archive of his current source. The local working copy had uncommitted changes at handoff, so a clone of the old GitHub branch alone may be missing Safepay, the Super Admin dashboard, monthly PDF reports and other updates. Confirm that the copy includes this file, `billing-service/src/modules/safepay/` and `admin-portal/src/pages/CompanyDashboardPage.jsx`.

For an existing clone, use the handoff branch name Usman actually shares.

```powershell
git fetch origin
git switch HANDOFF_BRANCH
git status --short
```

The source and database are separate. Use the supplied snapshot for the same demo records, or choose a **fresh local database** for new test records. The restore steps show how to create a separate staff account on your local copy.

## 2. Install dependencies

- Git, Node.js 24 with npm, and MySQL 8 or Docker Desktop.
- Android Studio SDK Tools, Android SDK Platform 36, Build Tools 36.0.0, Platform Tools (ADB), CMake, NDK 27.1.12297006 and JDK 17.
- Python with venv for the optional local ONNX sentiment service. Use a Python version supported by the ONNX Runtime version in `sentiment-service/requirements.txt`.

```powershell
node --version
npm.cmd --version
java -version

foreach ($service in 'admin-service','customer-service','billing-service','admin-portal','customer-app') {
  npm.cmd --prefix $service ci
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed in $service" }
}
```

Set `JAVA_HOME` to JDK 17. Put the Android SDK `platform-tools` directory on your PATH or invoke its `adb.exe` by full path. If Gradle reports that the SDK location is missing, create `customer-app/android/local.properties` with your own absolute SDK path, for example `sdk.dir=C:/Android/Sdk`. Use the SDK and signing files from your own machine.

## 3. Create local databases and environment files

Use an existing MySQL 8 instance, or create one with Docker. In this example MySQL is only available on laptop port **3336**. If using native MySQL on **3306**, use that port in the environment files instead.

```powershell
$WancomDbPassword = Read-Host 'Choose a local MySQL root password' -MaskInput
docker run --name wancom-local-db -e "MYSQL_ROOT_PASSWORD=$WancomDbPassword" -p 127.0.0.1:3336:3306 -d mysql:8.0
Remove-Variable WancomDbPassword
docker exec -it wancom-local-db mysql -uroot -p
```

Wait for MySQL to finish initializing before connecting. If this container already exists, run `docker start wancom-local-db`. At the MySQL prompt run the following for a fresh setup.

```sql
CREATE DATABASE IF NOT EXISTS isp_customer CHARACTER SET utf8mb4;
CREATE DATABASE IF NOT EXISTS isp_admin CHARACTER SET utf8mb4;
CREATE DATABASE IF NOT EXISTS isp_billing CHARACTER SET utf8mb4;
EXIT;
```

```powershell
foreach ($service in 'admin-service','customer-service','billing-service','admin-portal','sentiment-service') {
  if (!(Test-Path "$service/.env")) { Copy-Item "$service/.env.example" "$service/.env" }
}
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Run the key generator again for each distinct secret. Edit the resulting `.env` files.

| File | Set these values |
| --- | --- |
| `admin-service/.env` | `DATABASE_URL=mysql://root:ENCODED_PASSWORD@127.0.0.1:3336/isp_admin`, `PORT=3001`, separate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, shared `INTERNAL_SERVICE_SECRET`, admin `CNIC_ENCRYPTION_KEY`, `CUSTOMER_SERVICE_URL=http://127.0.0.1:3000`, `BILLING_SERVICE_URL=http://127.0.0.1:3002`, `ADMIN_PORTAL_ORIGIN=http://localhost:5173`. |
| `customer-service/.env` | `DATABASE_URL=mysql://root:ENCODED_PASSWORD@127.0.0.1:3336/isp_customer`, `PORT=3000`, `JWT_SECRET`, the same `INTERNAL_SERVICE_SECRET`, customer `CNIC_ENCRYPTION_KEY`, `ADMIN_SERVICE_URL=http://127.0.0.1:3001`, `BILLING_SERVICE_URL=http://127.0.0.1:3002`, `PASSWORD_SETUP_PUBLIC_URL=http://localhost:5173`. |
| `billing-service/.env` | `DATABASE_URL=mysql://root:ENCODED_PASSWORD@127.0.0.1:3336/isp_billing`, `PORT=3002`, `NODE_ENV=development`, the same `INTERNAL_SERVICE_SECRET`, a distinct `DEMO_GATEWAY_SECRET`, `DEMO_MODE=false`, `CUSTOMER_SERVICE_URL=http://127.0.0.1:3000`, `ADMIN_SERVICE_URL=http://127.0.0.1:3001`, `APP_TIMEZONE=Asia/Karachi`. |
| `admin-portal/.env` | `VITE_ADMIN_API_URL=http://localhost:3001/api`. Open the portal as `localhost` so the browser origin matches Admin Service. |
| `customer-app/.env` | Create this file with `EXPO_PUBLIC_API_URL=http://localhost:3000` and `EXPO_PUBLIC_CONNECTIONS_URL=http://localhost:5173/apply` for USB testing. |

Replace `ENCODED_PASSWORD` with the URL-encoded MySQL password. The two CNIC keys are separate 64-character hex values. When restoring existing encrypted data, use each original key for its corresponding database. Keep backend keys, passwords and `.env` files outside Git and outside browser or Android configuration.

### Fresh database

Initialize each schema and generate Prisma Client.

```powershell
foreach ($service in 'admin-service','customer-service','billing-service') {
  Push-Location $service
  try {
    npx.cmd prisma db push
    if ($LASTEXITCODE -ne 0) { throw "Schema initialization failed in $service" }
    npx.cmd prisma generate
    if ($LASTEXITCODE -ne 0) { throw "Prisma generation failed in $service" }
  } finally {
    Pop-Location
  }
}

npm.cmd --prefix customer-service run prisma:seed
```

The Customer seed creates sample packages and add-ons. Billing invoices are created through the portal workflow. In `admin-service/.env`, set `SUPER_ADMIN_EMAIL` to your own staff login email and `SUPER_ADMIN_PASSWORD` to a new password of at least 16 characters and at most 72 bytes. Then run:

```powershell
npm.cmd --prefix admin-service run seed
```

### Restoring the supplied demo snapshot

Use a **fresh, empty local MySQL instance**. The snapshot creates all three named schemas and replaces matching tables. Skip the **Fresh database** commands and seeds. Set the package path to the actual extracted folder. Use the Docker container from step 3 if you created it for this restore.

```powershell
$WancomHandoff = 'C:\path\to\extracted\wancom-handoff'
docker cp "$WancomHandoff\wancom-database.sql" wancom-local-db:/tmp/wancom-handoff.sql
docker exec -it wancom-local-db mysql -uroot -p
```

```sql
SOURCE /tmp/wancom-handoff.sql;
SELECT COUNT(*) AS branches FROM isp_admin.branches;
SELECT COUNT(*) AS customers FROM isp_customer.customers;
SELECT COUNT(*) AS invoices FROM isp_billing.invoices;
EXIT;
```

For native MySQL, use `SOURCE` with the extracted Windows path written using forward slashes. Use the snapshot with the handoff source revision. For older snapshots, see the migration and backfill notes in [overall.md](overall.md).

Edit the backend `.env` files using the table above, with your own MySQL password, new JWT secrets and one shared internal service secret. Then run this from the project root in PowerShell with `$WancomHandoff` still set:

```powershell
$WancomPrivate = Get-Content -LiteralPath "$WancomHandoff\wancom-private.json" -Raw | ConvertFrom-Json
function Set-WancomEnvValue([string]$File, [string]$Key, [string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { throw "Missing value for $Key" }
  $envPath = (Resolve-Path -LiteralPath $File).Path
  $lines = @(Get-Content -LiteralPath $envPath | Where-Object {
    $_ -notmatch ('^\s*#?\s*' + [regex]::Escape($Key) + '\s*=')
  })
  [IO.File]::WriteAllLines($envPath, [string[]]($lines + "$Key=$Value"))
}
Set-WancomEnvValue 'admin-service/.env' 'CNIC_ENCRYPTION_KEY' $WancomPrivate.adminCnicKey
Set-WancomEnvValue 'customer-service/.env' 'CNIC_ENCRYPTION_KEY' $WancomPrivate.customerCnicKey
Set-WancomEnvValue 'billing-service/.env' 'SAFEPAY_SANDBOX_PUBLIC_KEY' $WancomPrivate.safepaySandboxPublicKey
Set-WancomEnvValue 'billing-service/.env' 'SAFEPAY_SANDBOX_SECRET' $WancomPrivate.safepaySandboxSecret
Remove-Variable WancomPrivate

foreach ($service in 'admin-service','customer-service','billing-service') {
  Push-Location $service
  try {
    npx.cmd prisma generate
    if ($LASTEXITCODE -ne 0) { throw "Prisma generation failed in $service" }
  } finally {
    Pop-Location
  }
}
```

Create a new Super Admin on the **restored local copy**. Use PowerShell 7 and a staff email that does not already exist in the snapshot. The password prompt is masked. Existing staff records are preserved.

```powershell
Push-Location admin-service
try {
  $env:WANCOM_HANDOFF_ADMIN_EMAIL = Read-Host 'New local staff email'
  $env:WANCOM_HANDOFF_ADMIN_PASSWORD = Read-Host 'New local staff password (16 or more characters)' -MaskInput
  @'
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/isp_admin') {
  throw new Error('Use the restored local isp_admin database.');
}
const email = z.string().trim().toLowerCase().email().max(160).parse(process.env.WANCOM_HANDOFF_ADMIN_EMAIL);
const password = z.string().min(16).refine(value => Buffer.byteLength(value, 'utf8') <= 72).parse(process.env.WANCOM_HANDOFF_ADMIN_PASSWORD);
const prisma = new PrismaClient();
try {
  await prisma.staffUser.create({
    data: { name: 'WANCOM Handoff Admin', email, role: 'super_admin', passwordHash: await bcrypt.hash(password, 12) },
  });
  console.log('Local Super Admin created.');
} finally {
  await prisma.$disconnect();
}
'@ | node --input-type=module
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the local Super Admin. Use a unique staff email.' }
} finally {
  Remove-Item Env:WANCOM_HANDOFF_ADMIN_EMAIL,Env:WANCOM_HANDOFF_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  Pop-Location
}
```

Use the new login at the staff portal. The snapshot preserves customer password hashes. Existing login sessions and outstanding password links were cleared in the export. For Android, use a test subscriber's existing login or create an app password through the onboarding or recovery flow.

### Use an existing open invoice without SMTP

At the MySQL prompt on the restored database, find an unpaid invoice and its app username:

```sql
SELECT i.id, i.invoice_number, c.username, i.balance_due
FROM isp_billing.invoices i
JOIN isp_customer.customers c ON c.id = i.customer_id
WHERE i.status IN ('issued', 'partial', 'overdue') AND i.balance_due > 0
ORDER BY i.id;
```

The snapshot had open invoices **1** and **2**. Set `SAFEPAY_SANDBOX_INVOICE_ID` in `billing-service/.env` to the ID for your chosen subscriber. If you need to set a local app password for that subscriber, run this from the repository root in PowerShell 7. It updates that test customer's app password on the restored copy.

```powershell
Push-Location customer-service
try {
  $env:WANCOM_HANDOFF_CUSTOMER = Read-Host 'Restored test username'
  $env:WANCOM_HANDOFF_CUSTOMER_PASSWORD = Read-Host 'New local test app password (at least 8 characters)' -MaskInput
  @'
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/isp_customer') {
  throw new Error('Use the restored local isp_customer database.');
}
const username = process.env.WANCOM_HANDOFF_CUSTOMER.trim().toLowerCase();
const password = process.env.WANCOM_HANDOFF_CUSTOMER_PASSWORD;
if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) throw new Error('Invalid password length.');
const prisma = new PrismaClient();
try {
  await prisma.customer.update({ where: { username }, data: { passwordHash: await bcrypt.hash(password, 10) } });
  console.log('Local test password saved.');
} finally {
  await prisma.$disconnect();
}
'@ | node --input-type=module
  if ($LASTEXITCODE -ne 0) { throw 'Could not set the local app password.' }
} finally {
  Remove-Item Env:WANCOM_HANDOFF_CUSTOMER,Env:WANCOM_HANDOFF_CUSTOMER_PASSWORD -ErrorAction SilentlyContinue
  Pop-Location
}
```

Start or restart Billing Service. Sign in to Android with the chosen username and local password, then follow the checkout steps in section 6.

## 4. Start the website and services

Open four PowerShell terminals in the project root.

| Terminal | Command | Address |
| --- | --- | --- |
| Customer API | `npm.cmd --prefix customer-service run start:dev` | `http://localhost:3000` |
| Admin API | `npm.cmd --prefix admin-service run dev` | `http://localhost:3001` |
| Billing API | `npm.cmd --prefix billing-service run dev` | `http://localhost:3002` |
| Portal | `npm.cmd --prefix admin-portal run dev -- --host 127.0.0.1 --port 5173 --strictPort` | `http://localhost:5173` |

- Public website: `http://localhost:5173/`
- Apply for a connection: `http://localhost:5173/apply`
- Staff login: `http://localhost:5173/login`
- Dealer login: `http://localhost:5173/dealer/login`
- Super Admin opens **Dashboard** first. **Overview** is second. City reports and PDF downloads are under **Dashboard → City performance report**.

### Email and sentiment

For password setup and welcome emails, configure Customer Service `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS` and `MAIL_FROM` using the SMTP provider's settings and an SMTP credential. If Billing sends notifications, configure the same mail variables there as appropriate. The setup-password link uses **PASSWORD_SETUP_PUBLIC_URL**. Keep `http://localhost:5173` for the laptop or USB demo. For recipients on other devices, set the publicly reachable HTTPS portal origin. If an installed customer has no password yet, use **Resend setup link** in Connection Requests.

Set Customer Service `SENTIMENT_SERVICE_URL=http://127.0.0.1:8000` and the same `SENTIMENT_SERVICE_SECRET` in both Customer Service and the sentiment process. Start it from a separate terminal.

```powershell
Set-Location sentiment-service
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8000 --env-file .env
```

The sentiment service needs the tracked ONNX files in its directory. Support AI inference is optional. Configure `TRIAGE_ENDPOINT_URL`, `TRIAGE_MODEL` and `TRIAGE_HF_TOKEN` if you have the configured provider. Physical PPPoE and usage accounting need the separate lab described in [deploy/freeradius/README.md](deploy/freeradius/README.md).

## 5. Run the Android app

Enable Developer Options and USB debugging on the test phone. Connect it via USB, unlock it, and accept **Allow USB debugging?**. Use a browser such as Chrome on the phone for hosted checkout.

```powershell
adb devices
adb reverse tcp:3000 tcp:3000
adb reverse tcp:3001 tcp:3001
adb reverse tcp:3002 tcp:3002
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8081 tcp:8081

Set-Location customer-app
npm.cmd run android
```

Run `npm.cmd start -- --host localhost --port 8081` from `customer-app` if the development client needs Metro after installation. Rebuild and install after native changes. Reapply `adb reverse` if the phone reconnects and local requests stop working. If `adb devices` shows `unauthorized`, approve the USB prompt on the phone before retrying. Staff credentials are for the web portal; Android uses the customer username and password from the onboarding flow.

## 6. Reuse the Safepay sandbox

The existing sandbox owner email is **ahmad6515899@gmail.com**. If you applied `wancom-private.json` in step 3, the existing **Test Mode** merchant keys are already configured. The app and APIs use the merchant keys for checkout. For a fresh install without the package, obtain the keys privately from Usman or use a separate Safepay sandbox account.

In the Safepay dashboard, open the **Test Mode → Developer → API** screen and copy the sandbox public and secret keys. Put them only in `billing-service/.env`.

```dotenv
NODE_ENV=development
SAFEPAY_SANDBOX_PUBLIC_KEY=YOUR_SANDBOX_PUBLIC_KEY
SAFEPAY_SANDBOX_SECRET=YOUR_SANDBOX_SECRET_KEY
SAFEPAY_SANDBOX_INVOICE_ID=YOUR_OPEN_TEST_INVOICE_ID
```

### Create an open invoice and pay it

1. In **Locations**, create a test location and save an active coverage area that contains the test address pin. The first saved coverage area creates its direct WANCOM branch. Add the locations and coverage areas you need for all three demo cities. In **Packages & add-ons**, confirm the selected package is available for public applications.
2. Submit a new application through `/apply` using an email you can receive. Use synthetic subscriber details. In **Connection Requests**, approve it, record installation and provision the line. Complete the **Issue invoice** action when the request is ready. Open the welcome email and create the app password. The email contains the actual username, which is normally derived from the part before `@`.
3. In **Billing → Invoices**, open the new unpaid test invoice. Use its numeric database ID from the invoice detail URL or Billing Prisma Studio. The displayed invoice number, such as `WCM-2026-000004`, is a separate field. Put the ID in `SAFEPAY_SANDBOX_INVOICE_ID` and restart Billing Service. The checkout is enabled for that single invoice and its owning customer.
4. In Android sign in as that customer, open **Pay Bill**, then tap **Pay with Safepay (Test Mode)**. Verify the amount in the hosted checkout on `sandbox.api.getsafepay.com`. Use the official test Visa `4111 1111 1111 1111`, any future expiry and CVC `123`. Leave **Save card** off. You can reuse the same test card. Use the test card for all sandbox demonstrations.
5. Pay in the sandbox and return to WANCOM. The backend verifies Safepay's result before marking the invoice **Paid**. Keep USB reverse for port **3002** so the checkout return page can route back to the app. Check the invoice and payment history on the portal, then check the Super Admin dashboard. Confirmed test payments appear in the local development sales total.

For another payment demo, use an open invoice owned by your test customer or issue a fresh unpaid test invoice, then change the configured ID. Paid invoices in the snapshot stay paid. If the bill is visible but the Safepay button is missing, verify the ID, owner, open balance, both sandbox keys, non-production mode and service restart. Reopen **Pay Bill** after correcting the configuration. Sandbox transactions move no real money. A future live rollout needs approved merchant onboarding, live credentials and a separate production integration and verification pass.

## 7. Verify the handoff

```powershell
curl.exe -fsS http://localhost:3000/health
curl.exe -fsS http://localhost:3001/health
curl.exe -fsS http://localhost:3002/health
curl.exe -fsS http://localhost:8000/health
npm.cmd --prefix admin-service test
npm.cmd --prefix customer-service test -- --runInBand
npm.cmd --prefix billing-service test
npm.cmd --prefix admin-portal run build

Push-Location customer-app
npx.cmd tsc --noEmit
Pop-Location
```

Check the sentiment health endpoint only if you started that service. Billing integration tests that require isolated service credentials can skip when those credentials are absent. Run these manual checks before handing off:

- Submit and install one test connection. Confirm the welcome email, one-time password setup, and Android login.
- Issue an invoice, complete one sandbox payment, and confirm **Paid** in the app and portal. A closed or unsuccessful checkout should leave the bill open.
- Approve one add-on and check **Billing → Reports → Next month’s bill** by customer email. The approved add-on appears in the next monthly estimate.
- As Super Admin, open Dashboard and confirm branch counts, sales and the city subscriber chart. Select a city and month, click **Show report**, close and reopen the preview, then download the PDF. Compare billed, collected and outstanding figures against Billing. The dashboard refreshes while open and each PDF captures the figures shown when it was downloaded.
- Check a regular staff account. Its home is **Overview**, and access to company-wide report data is blocked.

## 8. Pick up development

| Change | Start here |
| --- | --- |
| Public website and staff screens | `admin-portal/src/app/router.jsx` and `admin-portal/src/pages/` |
| Staff APIs, roles and branch management | `admin-service/src/app.js` and `admin-service/src/modules/` |
| Onboarding, auth and customer profiles | `customer-service/src/connections/` and `customer-service/src/auth/` |
| Safepay and billing | `billing-service/src/modules/safepay/` and `billing-service/src/modules/` |
| Dashboard and monthly PDF | `admin-portal/src/pages/CompanyDashboardPage.jsx`, `admin-portal/src/lib/cityPerformancePdf.js` and `admin-service/src/modules/dashboard/` |
| Android | `customer-app/App.tsx`, `customer-app/src/` and `customer-app/android/` |

For each change, verify web, Android and the affected backend flow against a dedicated test customer. Push the handoff branch or share the archive separately from any test data and credentials.
