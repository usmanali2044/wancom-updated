# Run the current FYP project on this Mac

The active source is `/Users/usmanali/Desktop/projectisp/FYP`. Dependencies,
backend environments and the Python virtual environment are prepared. A copy of
the stopped local development database is stored in `FYP/tmp/mysql`. The old
project and its original data remain in `FYP-old`.

## Terminal 1: Portal and backend services

```bash
cd /Users/usmanali/Desktop/projectisp/FYP
bash scripts/start-local.sh
```

Open <http://localhost:5173/login>. Wait a few seconds for startup. Ctrl+C stops
the services launched by the script. Logs are in `tmp/run/`. Do not run the old
and new projects simultaneously: both use the same local ports.

The launcher starts MySQL on port 3336, Customer API on 3000, Admin API on 3001,
Billing API on 3002, Sentiment API on 8000 and the portal on 5173. It reuses an
already-running project database if present. It uses this Mac's installed MySQL
at `/usr/local/mysql/bin`.

The existing SuperAdmin login is retained. Its email and initial password are
saved in `admin-service/.env` as `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD`.

## Email and manager welcome messages

Admin, Customer and Billing Service environments use Namecheap Private Email
through `mail.privateemail.com:465` with the `support@wancom.online` mailbox.
The actual mailbox password is stored only in the ignored local `.env` files.
Restart the stack after changing SMTP settings.

Creating an active manager sends a styled welcome email with the username,
password, assigned location and portal link. The portal confirms whether the
welcome email was sent. If sending fails, the account still exists: do not submit
another creation request. No extra test manager account was created during setup.

SMTP authentication and receipt of a clearly labeled welcome preview in the support
mailbox were verified. `STAFF_PORTAL_URL` currently uses `http://localhost:5173`
for testing on this Mac. Set it to the public HTTPS portal address before sending
login invitations to managers who will access the portal from other computers.

## Terminal 2: Android app

Connect and unlock the Android phone, enable USB debugging and accept the USB
debugging authorization prompt if shown.

```bash
export JAVA_HOME="/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

cd /Users/usmanali/Desktop/projectisp/FYP/customer-app
adb devices
adb reverse tcp:3000 tcp:3000
adb reverse tcp:3002 tcp:3002
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8081 tcp:8081
npm run android
```

For later sessions with the development build already installed:

```bash
cd /Users/usmanali/Desktop/projectisp/FYP/customer-app
npm start -- --host localhost --port 8081
```

Keep the backend running and reapply the adb reverse commands after reconnecting
the phone. The Android app uses customer accounts; SuperAdmin uses the web portal.
The emailed customer password setup page sends through the portal's `/api` proxy,
so forwarding port 5173 is sufficient for that page; it does not call a separate
Admin API port on the phone. An unexpired, unused welcome link remains usable
after restarting the stack. Installation now proceeds directly to the upfront
invoice; PPPoE provisioning is managed separately from the customer record.
If installation reports `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, the phone has an
app signed by another key. Remove the old app only if you accept losing its local
app data, then retry installation. Do not uninstall preemptively.

## Payment status

This source includes Safepay Test Mode hosted checkout and server-side payment
verification. It is available for customer-owned unpaid invoices and is disabled in
production. It is not a configured live-money payment integration.

The local billing environment retains the wancom merchant's Safepay sandbox keys.
The temporary demonstration customer and invoice were removed at the user's
request; your own testing records are retained. Create customers and invoices
through the portal. No manually selected invoice ID is needed: with the sandbox
keys configured, each customer can pay their own unpaid invoices in Test Mode.

Sandbox checkout creation and the hosted test page were verified before removing
the temporary records. No payment was submitted.

For a future sandbox configuration, privately set these in `billing-service/.env`
and restart Billing Service:

```dotenv
SAFEPAY_SANDBOX_PUBLIC_KEY=YOUR_TEST_PUBLIC_KEY
SAFEPAY_SANDBOX_SECRET=YOUR_TEST_SECRET
# Optional: restrict checkout to one invoice; otherwise leave this variable unset.
# SAFEPAY_SANDBOX_INVOICE_ID=YOUR_OPEN_TEST_INVOICE_DATABASE_ID
```

Use an open invoice belonging to the customer signed in on Android.
Keep `NODE_ENV=development`. Port 3002 reverse is needed for the checkout return.
The app shows Pay with Safepay (Test Mode) for the customer's unpaid invoice.
An optional invoice ID can restrict this to one invoice during a focused demo.
The source also retains optional Stripe test integration and
staff-recorded offline payments. No live provider payment was tested in this setup.

See `usman2.md`, section 6, for the project's complete Safepay sandbox instructions.

## Technician workflow

Open **Technician jobs** in the web portal. Admin/SuperAdmin can register technicians with a branch, reporting manager, sectors and Installation and/or Repair/Maintenance skills. Technician usernames and temporary passwords are generated and emailed from the support mailbox, with first-login password change and email recovery. **Daily tasks are unlimited**, and **assignments can happen at any time of day**; workload is used for balanced assignment. Branch working days, holidays, leave and availability still apply. Managers handle leave, private messages, reassignment and installation completion approval from the same workspace. See `docs/technician-support.md` for the full flow.

After these source changes, stop Terminal 1 with Ctrl+C and rerun `bash scripts/start-local.sh`; reload Metro/the Android app to load the Support screen changes. No database reset or seed is needed.

## Creating WANCOM customers

In Customers → New customer, select City → WANCOM branch manager → Coverage area. The branch comes from the selected manager. These accounts use no dealer assignment and require no PPPoE, NAS IP, framed IP or ONU setup. Dealer-owned customer records remain in their separate dealer flow. A manager must have an active WANCOM branch/location; its coverage areas must also exist and be active. Creating a manager does not create coverage automatically.

The launcher watches Admin API source changes and Customer API compiled output. Rebuild Customer Service after TypeScript changes to reload it; restart the launcher once if it was started before watch mode was added.
