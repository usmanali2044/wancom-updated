import { AuthModule } from '../auth/auth.module';
import { BranchBillingController } from './branch-billing.controller';
import { ConnectionsController } from '../connections/connections.controller';
import { ConnectionsService } from '../connections/connections.service';
import { NetworkModule } from '../network/network.module';
import { Module } from '@nestjs/common';
import { InternalAdminController } from './internal-admin.controller';
import { InternalAdminService } from './internal-admin.service';
import { InternalServiceGuard } from './internal-service.guard';

@Module({
  imports: [NetworkModule, AuthModule],
  controllers: [InternalAdminController, ConnectionsController, BranchBillingController],
  providers: [InternalAdminService, InternalServiceGuard, ConnectionsService],
})
export class InternalAdminModule {}
