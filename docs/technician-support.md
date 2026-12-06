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

Every open customer-chat turn is now sent to the configured model, including billing, identity, off-topic questions and troubleshooting. The model owns classification, conversational replies and visit recommendations. The backend supplies the capped conversation, confirmed symptom facts, curated application knowledge and, for billing queries, a whitelisted authenticated customer's verified billing summary. State checks no longer select canned troubleshooting replies. Output validation rejects unsupported operational claims, repeated answered questions, private-data requests and unverified amounts; one corrective model attempt is allowed. Failure produces an explicitly labelled service notice, never simulated AI advice.

Assistant messages persist source (`model` or `notice`), model identifier, validation reason and visit recommendation in the existing JSON conversation. The app labels AI replies and service notices separately; legacy messages have unknown source and are not relabelled as model output. With inference unavailable, ticket registration/staff messages and explicit manual network-visit requests remain available. No visit is silently assigned from an offline notice. Model-recommended visits require customer confirmation; eligibility and actual assignment stay in the Admin backend. Neither this layer nor a passing mocked test proves the fine-tuned model's quality; live evaluation is required.

Customer messages create numbered tickets, are classified, and receive troubleshooting. The model may recommend an on-site visit for network issues. The application—not the model—selects a technician using operational records. Billing/general queries remain with support staff. Customers can request a network visit explicitly if the model is unavailable. Android shows the queue reason, assigned technician name/employee ID and progress, and offers resolution confirmation, optional rating and reopening when an issue remains unresolved.

Configure the model on Customer Service only:

```dotenv
ADMIN_SERVICE_URL=http://127.0.0.1:3001
TRIAGE_ENDPOINT_URL=https://your-running-endpoint/v1/chat/completions
TRIAGE_MODEL=askarikzm/university_llm-gguf
```

Set `TRIAGE_HF_TOKEN` only if authorization is required. The endpoint is called only when a customer sends a message requiring chatbot triage, not for queue retries, assignments, leave, manager–technician messages, reports, bill-payment operations or portal navigation. Billing questions inside customer support chat do use inference. Development and operational workflows work with the endpoint off; an explicit unavailable notice is shown during inference outages; category hints are only used for manual intake, not AI diagnosis. Model hosting/cold-start lifecycle is controlled separately in Hugging Face. Recent conversation text is pattern-redacted for common phone/CNIC/email/URL/IP patterns; raw subscriber records and credentials are not added to model prompts. Only whitelisted customer-owned billing aggregates may be included, with verified/unavailable status.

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

## Live evaluation — 5 December 2026

See [support-model-evaluation.json](support-model-evaluation.json) for the measured results and remaining failures. The latest 31-case regression run passed 25 automated contracts and failed 6; manual review found further weak wording. This is not a general accuracy estimate or a production-readiness pass. Application tests and isolated live dispatch flow passed, but the model still needs cleaned training examples and re-fine-tuning. Rejected output is labelled as an unverified service notice; provider failures are labelled unavailable. Neither is counted as a successful AI answer.

Reproduce synthetic live tests after configuring the endpoint and building Customer Service:

```sh
npm --prefix customer-service run build
node customer-service/scripts/check-live-support.cjs
node customer-service/scripts/check-live-dialogues.cjs
```

These scripts create no customers, tickets or technician assignments. They send synthetic prompts to the configured endpoint and save reports under tmp. A failing exit code is intentional when model-quality checks fail.

### Billing-first support check (5 December 2026)

Every open support turn now fetches the authenticated customer's billing summary and current service status. Network troubleshooting is paused with an explicitly labelled **service notice** only when current suspended/expired status has matching billing-service history and an unpaid invoice whose grace period passed and whose suspension was applied. An outstanding balance alone (which can include future invoices), manual suspension, missing history, an active connection or unavailable billing cannot establish a non-payment outage. Old records without matching evidence remain unconfirmed.

This is an authoritative billing check, not an AI-generated diagnosis; the payment notice works with the hosted model paused. Normal technical replies still require the model. Only aggregate billing/status facts reach inference; customer profile and invoice references remain server-side. New manual visit requests are also checked; already dispatched work is not cancelled by this feature. After paying, send another support message to refresh the check; payment must be verified and service activated before the hold clears. Disputed or already-paid charges should go to the branch manager.

Validation for this change: FYP Customer Service 107 tests passed; FYP.V3 116 passed; Billing Service 27 passed with 2 environment-dependent integration tests skipped. Both Customer Service builds and both mobile support-screen type/lint checks passed. No live inference was requested because the model was paused. These results do not replace the separately documented model-quality evaluation.

### Technician self profile (6 December 2026, FYP.V3)

Technicians can open **My profile** from the portal sidebar at `/technician-profile`. The read-only page shows their employee photo (or initials), personal/contact details, CNIC, employee ID, username, joining date, employment/account status, current availability or approved leave, reporting manager, branch/location, skills and assigned service areas. Missing details have explicit empty states; corrections remain with staff.

The existing `/api/technician-jobs/me` endpoint derives identity only from the authenticated session, enriches branch/manager/coverage names, and never includes staff password hashes. No editing or access to the staff directory is granted. Real HTTP fixture tests verify another staff ID cannot change the returned identity, manager/anonymous access is denied, and private staff credentials are absent. Portal production build, Admin Service regression tests (44 passed; database test separately passed), and profile-component desktop/mobile visual checks completed.
