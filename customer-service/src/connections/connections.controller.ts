import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { InternalServiceGuard } from '../internal-admin/internal-service.guard';
import { PasswordSetupService } from '../auth/password-setup.service';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { ConnectionsService } from './connections.service';

class CompletePasswordSetupDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;

  @IsString()
  @MaxLength(72)
  confirmPassword: string;
}

@Controller('internal/admin/connections')
@UseGuards(InternalServiceGuard)
export class ConnectionsController {
  constructor(private readonly service: ConnectionsService, private readonly setup: PasswordSetupService) {}
  @Post('password-setup') complete(@Body() body: CompletePasswordSetupDto) {
    return this.setup.complete(body.token, body.password, body.confirmPassword);
  }
  @Get('catalog') catalog() { return this.service.catalog(); }
  @Post('submit') submit(@Body() body: any) { return this.service.submit(body); }
  @Post('list') list(@Body() scope: any) { return this.service.list(scope); }
  @Post('summary') summary(@Body() scope: any) { return this.service.summary(scope); }
  @Post('installation-queue') installationQueue() { return this.service.installationQueue(); }
  @Post(':id/review') review(@Param('id') id: string, @Body() body: any) { return this.service.review(id, body); }
  @Post(':id/install') install(@Param('id') id: string, @Body() scope: any) { return this.service.install(id, scope); }
  @Post(':id/resend-setup') resendSetup(@Param('id') id: string, @Body() scope: any) { return this.service.resendSetup(id, scope); }
  @Post(':id/provision') provision(@Param('id') id: string, @Body() body: any) { return this.service.provision(id, body); }
  @Post(':id/invoice-target') invoiceTarget(@Param('id') id: string, @Body() scope: any) { return this.service.invoiceTarget(id, scope); }
}
