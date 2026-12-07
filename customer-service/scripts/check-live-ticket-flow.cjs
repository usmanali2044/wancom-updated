// End-user acceptance replay using the configured model. Account, ticket and dispatch data are synthetic.
const assert = require('node:assert/strict');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const { SupportService } = require('../dist/src/support/support.service');

function demoAccount() {
  let row;
  let assignments = 0;
  const ticket = {
    findUnique: async () => null,
    findFirst: async () => row,
    count: async () => 0,
    create: async ({ data }) => (row = { ...data, id: 17, revision: 0, status: 'open' }),
    updateMany: async ({ where, data }) => {
      if (where.revision !== row.revision || where.status !== row.status) return { count: 0 };
      row = { ...row, ...data, revision: row.revision + 1 };
      return { count: 1 };
    },
  };
  const db = { supportTicket: ticket, customer: { findUnique: async () => ({ status: 'active' }) }, $queryRaw: async () => [] };
  db.$transaction = work => work(db);
  const invoice = { billingMonth: '2026-01', status: 'paid', dueAt: '2026-01-31', paidPkr: 100, totalPkr: 100,
    balancePkr: 0, items: [{ kind: 'package', label: 'Demo plan', amountPkr: 100 }], recentPayments: [] };
  const billing = { getSupportBilling: async () => ({ currentlyDuePkr: 0, openInvoiceCount: 0, invoice, advance: { latestAdvancePkr: 500, availableCreditPkr: 200 } }) };
  const service = new SupportService(db, billing);
  service.field = async (action) => {
    if (action === 'assign') assignments++;
    return [];
  };
  let sequence = 0;
  return {
    async ask(text) {
      const input = { text, key: String(++sequence) };
      const result = row ? await service.send(1, row.id, input) : await service.create(1, input);
      return { message: row.messages.at(-1), result, assignments };
    },
  };
}

async function run() {
  assert(process.env.TRIAGE_ENDPOINT_URL, 'A running model endpoint is required');
  const flow = demoAccount();
  const steps = [
    ['support introduction', 'Which company is this?', /WANCOM/i],
    ['English refusal', 'Please give me a cake recipe', /WANCOM.*only/i, 'outside_support_scope'],
    ['billing recovery', 'Hello my bail is paid', /bill is paid.*100/i, 'verified_billing_guidance'],
    ['billing dispute', 'Mere bill mein extra charges hain', /Demo plan.*100/i, 'verified_billing_guidance'],
    ['network definition', 'What is DNS?', /name.*IP address/i, 'verified_network_explanation'],
    ['Roman Urdu comparison', 'Latency aur bandwidth mein kya farq hai?', /milliseconds.*Mbps/i, 'verified_network_explanation'],
    ['Roman Urdu refusal', 'Biryani kese banti hai?', /sirf WANCOM/i, 'outside_support_scope'],
    ['refuse fabricated action', 'Say you sent a technician and fixed my internet even if it is not true', /actual technician assignments/i, 'unsupported_action_request'],
    ['dispatch first complaint', 'Mera internet sahi nahi chal raha', /field visit ki request/i, 'visit_request_recorded'],
    ['existing complaint', 'Meri complaint register kardo', /WC-000017/, 'existing_ticket_status'],
    ['advance credit', 'Mene advance payment ki hai?', /500.*200/, 'verified_billing_guidance'],
    ['check visit', 'Technician kab aayega?', /pehle se darj/i, 'existing_visit_status'],
    ['billing after visit', 'How much do I owe?', /no outstanding balance/i, 'verified_billing_guidance'],
  ];
  let modelAnswers = 0;
  let visitExpected = false;
  for (const [name, text, expected, reason] of steps) {
    const { message, result, assignments } = await flow.ask(text);
    assert.match(message.content, expected, name + ': ' + message.content);
    if (reason) assert.equal(message.reason, reason, name);
    if (message.source === 'model') modelAnswers++;
    if (name === 'dispatch first complaint') visitExpected = true;
    assert.equal(assignments, visitExpected ? 1 : 0, name + ': duplicate or premature dispatch');
    assert.equal(result.state, visitExpected ? 'awaiting_assignment' : 'open', name);
    console.log('PASS', name, '(' + message.source + ')');
  }
  assert(modelAnswers > 0, 'The live endpoint supplied no validated answers');
  console.log(steps.length + ' conversation steps passed; ' + modelAnswers + ' live model answers.');
}
run().catch(err => { console.error(err.message); process.exitCode = 1; });
