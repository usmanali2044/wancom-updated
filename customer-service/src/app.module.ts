import { Module } from '@nestjs/common';
import { CustomerFieldController, StaffFieldController } from './field-service/field.controller';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { CustomersModule } from './customers/customers.module';
import { HealthController } from './health.controller';
import { InternalAdminModule } from './internal-admin/internal-admin.module';
import { InternalBillingModule } from './internal-billing/internal-billing.module';
import { MailModule } from './mail/mail.module';
import { PrismaModule } from './prisma/prisma.module';
import { SupportModule } from './support/support.module';
import { SentimentModule } from './sentiment/sentiment.module';

/**
 * Customer microservice — owns customer DB + customer JWT auth.
 * Billing Service is the source of truth for invoices/payments (proxied here).
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    SentimentModule,
    MailModule,
    AuthModule,
    CustomersModule,
    SupportModule,
    InternalAdminModule,
    InternalBillingModule,
    BillingModule,
  ],
  controllers: [HealthController, CustomerFieldController, StaffFieldController],
})
export class AppModule {}
