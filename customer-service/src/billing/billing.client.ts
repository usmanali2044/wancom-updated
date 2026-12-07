import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { SupportAdvance, SupportInvoice, SupportPayment } from './support-billing';
import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
import { createHmac, randomUUID } from 'crypto';

@Injectable()
export class BillingClient {
  private readonly http: AxiosInstance;
  private readonly demoSecret: string;

  constructor(private readonly config: ConfigService) {
    const baseURL = this.config.get<string>('BILLING_SERVICE_URL') || 'http://127.0.0.1:3002';
    const secret = this.config.get<string>('INTERNAL_SERVICE_SECRET') || '';
    this.demoSecret = this.config.get<string>('DEMO_GATEWAY_SECRET') || '';
    this.http = axios.create({
      baseURL,
      timeout: 10000,
      headers: { 'x-service-secret': secret },
    });
  }

  private actorHeaders(customerId: number) {
    return {
      'x-actor-id': String(customerId),
      'x-actor-role': 'customer',
      'x-request-id': randomUUID(),
    };
  }

  signDemoPayload(payload: object) {
    if (!this.demoSecret) throw new HttpException('Demo payments are disabled', 503);
    return createHmac('sha256', this.demoSecret).update(JSON.stringify(payload)).digest('hex');
  }

  async checkoutCapabilities(customerId: number) {
    try {
      return (await this.http.get('/internal/payments/checkout-capabilities', { headers: this.actorHeaders(customerId) })).data;
    } catch {
      throw new HttpException('Payment options are temporarily unavailable. Please refresh and try again.', 503);
    }
  }

  async createStripeCheckout(customerId: number, invoiceId: number, idempotencyKey: string) {
    try {
      return (await this.http.post('/internal/payments/stripe-checkout', { invoiceId, idempotencyKey }, {
        headers: this.actorHeaders(customerId),
      })).data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response) {
        throw new HttpException(error.response.data, error.response.status);
      }
      throw new HttpException('Online checkout is unavailable', 503);
    }
  }

  async safepay(customerId: number, invoiceId: number, action: 'checkout' | 'verify') {
    try {
      return (await this.http.post(`/internal/payments/safepay-${action}`, { invoiceId }, {
        headers: this.actorHeaders(customerId),
      })).data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response) {
        throw new HttpException(error.response.data, error.response.status);
      }
      throw new HttpException('Safepay sandbox is temporarily unavailable', 503);
    }
  }

  async getInvoices(customerId: number, query: Record<string, any> = {}) {
    const { data } = await this.http.get('/internal/invoices', {
      params: { ...query, customerId },
      headers: this.actorHeaders(customerId),
    });
    return data;
  }

  async getInvoice(customerId: number, invoiceId: number) {
    const { data } = await this.http.get(`/internal/invoices/${invoiceId}`, {
      headers: this.actorHeaders(customerId),
    });
    return data;
  }

  async getSupportBilling(customerId: number, includeInvoice = false, includeLastPayment = false, includeAdvance = false) {
    const base = this.config.get<string>('BILLING_SERVICE_URL') || 'http://127.0.0.1:3002';
    const secret = this.config.get<string>('INTERNAL_SERVICE_SECRET');
    if (!secret) throw new Error('Internal billing authentication is unavailable');
    const transport = new StreamableHTTPClientTransport(new URL(base.replace(/\/$/, '') + '/internal/support-billing/mcp'), {
      requestInit: { headers: { ...this.actorHeaders(customerId), 'x-service-secret': secret }, redirect: 'error' },
    });
    const client = new Client({ name: 'wancom-customer-support', version: '1.0.0' });
    const options = { signal: AbortSignal.timeout(4500), timeout: 4500 };
    try {
      await client.connect(transport, options);
      const result = await client.callTool({ name: 'get_customer_billing', arguments: { includeInvoice, includeLastPayment, ...(includeAdvance ? { includeAdvance } : {}) } }, undefined, options);
      if (result.isError || !result.structuredContent) throw new Error('Billing MCP tool unavailable');
      return result.structuredContent as {
        currentlyDuePkr: number;
        openInvoiceCount: number;
        supportSuspensions: { invoiceNumber: string }[];
        invoice: SupportInvoice | null;
        lastPayment: SupportPayment | null;
        advance?: SupportAdvance;
      };
    } finally {
      await client.close();
    }
  }

  async getSummary(customerId: number) {
    const { data } = await this.http.get(`/internal/invoices/customer/${customerId}/summary`, {
      headers: this.actorHeaders(customerId),
    });
    return data;
  }

  async getPayments(customerId: number, query: Record<string, any> = {}) {
    const { data } = await this.http.get('/internal/payments', {
      params: { ...query, customerId },
      headers: this.actorHeaders(customerId),
    });
    return data;
  }

  async getPayment(customerId: number, paymentId: number) {
    return (await this.http.get('/internal/payments/' + paymentId, { headers: this.actorHeaders(customerId) })).data;
  }

  async getCredit(customerId: number) {
    const { data } = await this.http.get(`/internal/payments/customer/${customerId}/credit`, {
      headers: this.actorHeaders(customerId),
    });
    return data;
  }

  async createPayment(customerId: number, body: any) {
    const { data } = await this.http.post(
      '/internal/payments',
      {
        ...body,
        customerId,
        createdByType: 'customer',
        createdById: String(customerId),
      },
      { headers: this.actorHeaders(customerId) },
    );
    return data;
  }

  async submitDemoResult(customerId: number, paymentId: number, outcome: string) {
    const payment = await this.http.get(`/internal/payments/${paymentId}`, {
      headers: this.actorHeaders(customerId),
    });
    const payload = {
      paymentId: Number(paymentId),
      outcome,
      providerReference: payment.data.providerReference,
    };
    const signature = this.signDemoPayload(payload);
    const { data } = await this.http.post(
      `/internal/payments/${paymentId}/demo-result`,
      { outcome, signature },
      {
        headers: {
          ...this.actorHeaders(customerId),
          'x-demo-signature': signature,
          'x-demo-signed-by': 'customer-service',
        },
      },
    );
    return data;
  }

  async createAdvancePayment(customerId: number, body: any) {
    return this.createPayment(customerId, {
      ...body,
      advance: true,
      invoiceId: null,
    });
  }
}
