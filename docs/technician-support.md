# Technician operations and customer support

The workflow is Admin/SuperAdmin → branch Manager → Technician → Customer. Existing dealer features are outside this workflow.

## Local startup

The local database has already been updated. Restart Terminal 1 with `bash scripts/start-local.sh` from the FYP directory so both services load the changes. Start the Android app in Terminal 2 as described in `RUN-LOCAL.md`.

On another existing lab database, review and apply `admin-service/prisma/manual-migrations/technician_workforce.sql` once, after the earlier `technician_support.sql` migration. Alternatively, review `prisma db push` against that database. Never use reset or reseed to upgrade an existing database. Regenerate the Admin Prisma client afterward. Customer Service uses its existing support-ticket schema.

## Registration and access

Open **Technician jobs → Register technician** as Admin/SuperAdmin. Enter identity/contact/emergency details, joining date, optional photo, one branch, its reporting manager, one or both skills, and covered sectors; daily tasks are unlimited. The server generates an employee code, username and random temporary password and emails them through the existing support mailbox. Only hashes are stored. The temporary password expires after 48 hours and first login requires a password change. A delivery failure leaves the account intact; use **Technician profiles → Full employment record → Resend access email**. Once initial setup is complete, the technician uses **Forgot password** on the sign-in page. Reset links expire after 30 minutes and work once.

Administrators see every technician. Managers see records and work within their assigned branch. Directory CNICs are masked; opening full records is audited. Technicians see their own work, leave, performance and private manager conversation. Generic staff editing/deletion cannot bypass technician employment rules.

Registration formats CNIC hyphens as you type and shows the selected photo and filename before saving. A tick confirmation popup displays the saved employee ID, username and email delivery result. View record opens that technician's entry; the saved state prevents accidental repeat registration. Account creation sends access automatically, like manager creation. **Email access** and the full employment record offer **Resend initial access email** only while initial password setup is pending. After setup, the technician uses **Forgot password** themselves. Staff users can be filtered by role, including Managers and Technicians; technician employment actions stay in Technician jobs.

## Automatic dispatch and queue

Job operations are read-only for Admin/SuperAdmin: they can view visits, notes, tickets and history, but cannot create, reassign, cancel, reply to tickets or record technician progress. Staff registration, access delivery and branch configuration remain administrative responsibilities. The owning branch manager creates/reassigns visits, replies to customers, reviews installations and cancels visits with a mandatory recorded reason. Only the assigned technician starts, blocks, resumes or submits work. Installed equipment is recorded only for installation visits. Cancelling a visit retains the complaint as unresolved, awaiting another assignment; it does not resolve the customer ticket.

- Skills: Installation and Repair/Maintenance; existing maintenance skill values remain compatible.
- New assignments are permitted at any time of day; there is no 9am–3pm restriction. Default working days are Monday–Saturday, evaluated in Asia/Karachi time. Admins and branch managers can configure working days and holiday dates under **Branch calendar**.
- Complaints and approved installation requests enter a persistent queue at any time. The queue shows a waiting reason and retries every minute and after relevant operational changes. No manager approval is required for normal assignment, and no LLM request is made by the queue worker.
- Eligibility requires active employment, branch/sector coverage, the required skill, availability and no approved leave. There is no daily task cap. Completed and unfinished work is tracked for reporting and workload balancing. Candidates are ordered by workload then internal technician ID.
- Assignment uses serializable transactions with conflict retries. The technician can have only one visit in progress; they must finish or block it before starting another.
- Managers can reassign with a recorded reason at any time of day. Branch calendar, skill, coverage, leave and availability checks still apply.
- Statuses: queued → scheduled (shown as assigned) → in_progress → completed. Blocked/cancelled are explicit supporting outcomes. Activity records include actor, time, notes and reassignment explanations.

## Complaints and chatbot

Customer messages create numbered tickets, are classified, and receive troubleshooting. The model may recommend an on-site visit for network issues. The application—not the model—selects a technician using operational records. Billing/general queries remain with support staff. Customers can request a network visit explicitly if the model is unavailable. Android shows the queue reason, assigned technician name/employee ID and progress, and offers resolution confirmation, optional rating and reopening when an issue remains unresolved.

Configure the model on Customer Service only:

```dotenv
ADMIN_SERVICE_URL=http://127.0.0.1:3001
TRIAGE_ENDPOINT_URL=https://your-running-endpoint/v1/chat/completions
TRIAGE_MODEL=askarikzm/university_llm-gguf
```

Set `TRIAGE_HF_TOKEN` only if authorization is required. The endpoint is called only when a customer sends a message requiring chatbot triage, not for queue retries, assignments, leave, chat, reports, billing or portal navigation. Development and operational workflows work with the endpoint off; basic keyword intake is used during inference outages. Model hosting/cold-start lifecycle is controlled separately in Hugging Face. Recent conversation text is pattern-redacted for common phone/CNIC/email/URL/IP patterns; subscriber records and credentials are not added to model prompts.

## Installation approval and payment

Application approved → installation queue → automatic eligible technician assignment → technician starts work and submits notes, equipment and optional image evidence → awaiting_approval → owning branch manager approves or returns for follow-up. **Technician jobs → Jobs → Installation approvals** contains the review actions. Approval records installation in Customer Service and preserves the existing welcome/password-setup email flow. An interrupted approval can be retried by the reviewing manager without marking installation twice. Direct installation buttons cannot bypass the technician completion review. Upfront invoice issuance, SafePay sandbox settlement and service activation remain separate. PPPoE is not reintroduced as an installation or billing prerequisite.

## Leave, messages and employment

Technicians request full-day leave with dates and detailed reasons. Their reporting manager approves/rejects with a response. Pending leave does not block assignment. Approved leave blocks those dates and returns affected unfinished visits to the queue; future leave takes effect automatically when its dates arrive.

**Messages** is private between the technician and reporting manager, with optional job links, up to three images and read indicators. Chat never performs operational actions implicitly. Notifications in the workspace show unread messages, pending leave, assigned visits and installation reviews. These are in-portal notifications; native push notifications are not configured.

Only the reporting manager in the owning branch can terminate a technician. A reason and effective date are required. Today takes effect immediately; a future date is processed by the queue worker, and authentication/assignment also enforce the effective date. Existing sessions are revoked, unfinished visits are queued, and employment/job/message history is retained. Branch transfers preserve historical job ownership/events and close pending leave requests with a request to resubmit to the new manager.

## Reporting and verification

**Reports and logs** offers rolling 7-day and 30-day metrics: assigned/completed jobs, installation/repair split, pending/blocked/overdue work, reopened visits, first-visit completions, average work duration and customer rating, plus an activity log. Assignment totals are based on current ownership; use the event history to inspect transfers/reassignments rather than interpreting these totals as a historical individual ranking.

```sh
npm --prefix admin-service test
npm --prefix customer-service test -- --runInBand
npm --prefix admin-portal run build
npm --prefix customer-app run lint
cd customer-app
npx tsc --noEmit
```

A separate local integration check creates uniquely identified temporary fixtures, disables fixture email delivery, tests API isolation and workflow transitions, and removes only its own fixtures in `finally`:

```sh
cd admin-service
WORKFORCE_DB_TEST=true node --test tests/technician-workflow.integration.test.js
```

Live model responses and physical-device interaction must be verified separately from unit/integration tests. Never treat fallback responses as proof that Hugging Face inference is working.
