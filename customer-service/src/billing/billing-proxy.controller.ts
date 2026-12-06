import axios from 'axios';
import { billingDocument } from './billing-document';
import { discountPaisa, packageDiscount } from '../packages/package-pricing';
import { IsInt, IsString, Matches, Min } from 'class-validator';
import { Body, Controller, Get, Header, HttpException, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BillingClient } from './billing.client';
import { PrismaService } from '../prisma/prisma.service';

class StripeCheckoutDto {
  @IsInt()
  @Min(1)
  invoiceId: number;

  @IsString()
  @Matches(/^[a-z0-9-]{12,60}$/i)
  idempotencyKey: string;
}

class SafepayInvoiceDto {
  @IsInt()
  @Min(1)
  invoiceId: number;
}

@Controller('api/customer')
@UseGuards(JwtAuthGuard)
export class BillingProxyController {
  constructor(
    private readonly billing: BillingClient,
    private readonly prisma: PrismaService,
  ) {}

  @Get('me/invoices')
  invoices(@Req() req: any, @Query() query: Record<string, string>) {
    return this.billing.getInvoices(req.user.sub, query);
  }

  @Get('me/invoices/:id')
  invoice(@Req() req: any, @Param('id') id: string) {
    return this.billing.getInvoice(req.user.sub, Number(id));
  }

  @Get('me/billing-summary')
  async billingSummary(@Req() req: any) {
    try {
      const summary = await this.billing.getSummary(req.user.sub);
      return this.mapSummaryForApp(summary, false);
    } catch {
      return this.localEstimate(req.user.sub);
    }
  }

  @Get('me/payments')
  payments(@Req() req: any, @Query() query: Record<string, string>) {
    return this.billing.getPayments(req.user.sub, query);
  }

  @Get('me/invoices/:id/document')
  @Header('Cache-Control', 'no-store')
  invoiceDocument(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.document('invoice', req.user.sub, () => this.billing.getInvoice(req.user.sub, id));
  }

  @Get('me/payments/:id/receipt')
  @Header('Cache-Control', 'no-store')
  receipt(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.document('receipt', req.user.sub, () => this.billing.getPayment(req.user.sub, id));
  }

  private async document(kind: 'invoice' | 'receipt', customerId: number, fetchRecord: () => Promise<any>) {
    let record: any;
    try {
      record = await fetchRecord();
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      if (status === 403 || status === 404) throw new HttpException('Billing document not found', 404);
      throw new HttpException('Billing documents are temporarily unavailable', 503);
    }
    if (!record || Number(record.customerId) !== customerId) throw new HttpException('Billing document not found', 404);
    return billingDocument(kind, record);
  }

  @Get('me/credit')
  credit(@Req() req: any) {
    return this.billing.getCredit(req.user.sub);
  }

  @Get('me/checkout-capabilities')
  checkoutCapabilities(@Req() req: any) {
    return this.billing.checkoutCapabilities(req.user.sub);
  }

  @Post('me/safepay-checkout')
  safepayCheckout(@Req() req: any, @Body() body: SafepayInvoiceDto) {
    return this.billing.safepay(req.user.sub, body.invoiceId, 'checkout');
  }

  @Post('me/safepay-verify')
  safepayVerify(@Req() req: any, @Body() body: SafepayInvoiceDto) {
    return this.billing.safepay(req.user.sub, body.invoiceId, 'verify');
  }

  @Post('me/stripe-checkout')
  stripeCheckout(@Req() req: any, @Body() body: StripeCheckoutDto) {
    return this.billing.createStripeCheckout(req.user.sub, body.invoiceId, body.idempotencyKey);
  }

  @Post('me/payments')
  createPayment(@Req() req: any, @Body() body: any) {
    return this.billing.createPayment(req.user.sub, {
      ...body,
      idempotencyKey: body.idempotencyKey || `cust-${req.user.sub}-${Date.now()}`,
    });
  }

  @Post('me/payments/:id/demo-result')
  demoResult(@Req() req: any, @Param('id') id: string, @Body() body: { outcome: string }) {
    return this.billing.submitDemoResult(req.user.sub, Number(id), body.outcome);
  }

  @Post('me/advance-payments')
  advance(@Req() req: any, @Body() body: any) {
    return this.billing.createAdvancePayment(req.user.sub, {
      ...body,
      idempotencyKey: body.idempotencyKey || `adv-${req.user.sub}-${Date.now()}`,
    });
  }

  private mapSummaryForApp(summary: any, estimate: boolean) {
    const next = summary.nextInvoice;
    const items = next?.items || [];
    const packageItem = items.find((i: any) => i.type === 'package');
    const discountItem = items.find((i: any) => i.type === 'discount');
    const addonItems = items.filter((i: any) => i.type === 'addon');
    return {
      customerId: summary.customerId,
      payablePkr: Number(summary.currentlyDuePkr || 0),
      walletBalance: Number(summary.creditBalance || 0),
      creditBalance: Number(summary.creditBalance || 0),
      openInvoiceCount: summary.openInvoiceCount,
      nextDueAt: summary.nextDueAt,
      nextInvoice: next,
      packageName: next?.packageName || packageItem?.description || null,
      monthlyPkr: packageItem ? Number(packageItem.unitAmount) : 0,
      discount: discountItem
        ? { name: discountItem.description, amountPkr: Math.abs(Number(discountItem.lineTotal)) }
        : null,
      netMonthlyPkr: packageItem
        ? Math.max(0, Number(packageItem.lineTotal) + Number(discountItem?.lineTotal || 0))
        : 0,
      addOns: addonItems.map((a: any) => ({
        code: a.referenceId,
        name: a.description,
        monthlyPkr: Number(a.lineTotal),
      })),
      addOnsMonthlyPkr: addonItems.reduce((s: number, a: any) => s + Number(a.lineTotal), 0),
      installationFeePkr: Number(next?.installationTotal || 0),
      nextInvoicePkr: next ? Number(next.total) : 0,
      estimate,
      note: Number(summary.currentlyDuePkr || 0) > 0
        ? 'You have an open balance. Confirm payment in the app to restore or continue service.'
        : 'No outstanding amount right now.',
    };
  }

  private async localEstimate(customerId: number) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        package: { include: { discounts: { where: { isActive: true } } } },
        activeDiscount: true,
        addons: { where: { status: 'active' }, include: { addonType: true } },
      },
    });
    if (!customer) return { payablePkr: 0, estimate: true, note: 'Customer not found' };
    const price = Number(customer.package?.pricePkr ?? 0);
    const assigned = customer.activeDiscount?.packageId === customer.package?.id ? customer.activeDiscount : null;
    const discount = packageDiscount(price, customer.package?.discounts ?? [], assigned);
    const savings = discountPaisa(price, discount);
    const discountPkr = savings / 100;
    const netMonthlyPkr = (Math.round(price * 100) - savings) / 100;
    const addOns = customer.addons.map((item) => ({
      code: item.addonCode,
      name: item.addonType.name,
      monthlyPkr: Number(item.addonType.pricePkr),
    }));
    const addOnsMonthlyPkr = addOns.reduce((total, item) => total + item.monthlyPkr, 0);
    const nextInvoicePkr = netMonthlyPkr + addOnsMonthlyPkr;
    return {
      customerId,
      username: customer.username,
      packageName: customer.package?.name ?? null,
      monthlyPkr: price,
      discount: discount ? { name: discount.name, amountPkr: discountPkr } : null,
      netMonthlyPkr,
      addOns,
      addOnsMonthlyPkr,
      installationFeePkr: 0,
      nextInvoicePkr,
      walletBalance: 0,
      creditBalance: 0,
      payablePkr: customer.status === 'expired' ? nextInvoicePkr : 0,
      estimate: true,
      note: 'Billing service unavailable — showing local estimate only.',
    };
  }
}
