import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { issueMonthlyDealerBills } from './modules/dealers/bandwidth.routes.js';

const server = app.listen(env.PORT, process.env.LISTEN_HOST || '0.0.0.0', () => console.log(`Admin service http://localhost:${env.PORT}`));
let issuingBills = false;
async function issueBills() {
  if (issuingBills) return;
  issuingBills = true;
  try {
    await issueMonthlyDealerBills();
  } catch (error) {
    console.error('Dealer monthly billing check failed', error.code ?? error.name);
  } finally {
    issuingBills = false;
  }
}
const dealerBilling = setInterval(issueBills, 60 * 60 * 1000);
dealerBilling.unref();
void issueBills();
async function shutdown() { clearInterval(dealerBilling); server.close(async () => { await prisma.$disconnect(); process.exit(0); }); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
