import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { InternalAdminService } from './internal-admin.service';
import { InternalServiceGuard } from './internal-service.guard';

@Controller('internal/admin')
@UseGuards(InternalServiceGuard)
export class InternalAdminController {
  constructor(private readonly service: InternalAdminService) {}

  @Get('company-dashboard') companyDashboard() {
    return this.service.companyDashboard();
  }

  @Get('company-dashboard/branch/:branchId') branchDashboard(@Param('branchId', ParseIntPipe) branchId: number) {
    return this.service.companyDashboard(branchId);
  }

  @Post('company-dashboard/monthly') monthlyGrowth(@Body() body: {
    city: string; branchIds: number[]; start: string; end: string; branchOnly?: boolean;
  }) {
    return this.service.monthlyGrowth(body);
  }

  @Get('dashboard') dashboard(@Query('cities') cities?: string, @Query('dealerIds') dealerIds?: string, @Query('branchIds') branchIds?: string, @Query('days') days?: string) {
    const range = Number(days);
    return this.service.dashboard(this.parseCities(cities), this.parseIds(dealerIds), this.parseIds(branchIds), [7, 30, 90].includes(range) ? range : 30);
  }

  @Get('customers') customers(@Query() query: Record<string, string>) {
    return this.service.customers({ ...query, cities: this.parseCities(query.cities || query.city), dealerIds: this.parseIds(query.dealerIds), branchIds: this.parseIds(query.branchIds) });
  }

  @Get('customers/next-month-bill') nextMonthBill(@Query() query: Record<string, string>) {
    return this.service.nextMonthBill(query.email, this.parseCities(query.cities), this.parseIds(query.dealerIds), this.parseIds(query.branchIds));
  }

  @Get('customers/:id') customer(@Param('id') id: string) {
    return this.service.customer(Number(id));
  }

  @Post('customers') createCustomer(@Body() body: any) {
    return this.service.createCustomer(body);
  }

  @Patch('customers/:id') updateCustomer(@Param('id') id: string, @Body() body: any) {
    return this.service.updateCustomer(Number(id), body);
  }

  @Patch('customers/:id/status') updateStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.updateStatus(Number(id), body);
  }

  @Patch('customers/:id/network') provisionNetwork(@Param('id') id: string, @Body() body: any) {
    return this.service.provisionNetwork(Number(id), body);
  }

  @Delete('customers/:id') deleteCustomer(@Param('id') id: string) {
    return this.service.deleteCustomer(Number(id));
  }

  @Get('packages') packages(@Query('includeInactive') includeInactive?: string) { return this.service.packages(includeInactive === 'true'); }
  @Post('packages') createPackage(@Body() body: any) { return this.service.createPackage(body); }
  @Patch('packages/:id') updatePackage(@Param('id') id: string, @Body() body: any) { return this.service.updatePackage(Number(id), body); }
  @Delete('packages/:id') retirePackage(@Param('id') id: string) { return this.service.retirePackage(Number(id)); }

  @Get('addon-types') addonTypes(@Query('includeInactive') includeInactive?: string) { return this.service.addonTypes(includeInactive === 'true'); }
  @Post('addon-types') createAddon(@Body() body: any) { return this.service.createAddon(body); }
  @Patch('addon-types/:code') updateAddon(@Param('code') code: string, @Body() body: any) { return this.service.updateAddon(code, body); }
  @Delete('addon-types/:code') deleteAddon(@Param('code') code: string) { return this.service.deleteAddon(code); }

  @Get('discounts') discounts() { return this.service.discounts(); }
  @Post('discounts') createDiscount(@Body() body: any) { return this.service.createDiscount(body); }
  @Patch('discounts/:id') updateDiscount(@Param('id') id: string, @Body() body: any) { return this.service.updateDiscount(Number(id), body); }
  @Delete('discounts/:id') deleteDiscount(@Param('id') id: string) { return this.service.deleteDiscount(Number(id)); }

  @Get('service-requests') serviceRequests(@Query() query: Record<string, string>) {
    return this.service.serviceRequests({ ...query, cities: this.parseCities(query.cities || query.city), dealerIds: this.parseIds(query.dealerIds), branchIds: this.parseIds(query.branchIds) });
  }
  @Patch('service-requests/:id') processServiceRequest(@Param('id') id: string, @Body() body: any) {
    return this.service.processServiceRequest(Number(id), body);
  }
  @Get('complaints') complaints(@Query() query: Record<string, string>) {
    return this.service.complaints({ ...query, cities: this.parseCities(query.cities || query.city), dealerIds: this.parseIds(query.dealerIds), branchIds: this.parseIds(query.branchIds) });
  }
  @Get('feedback') feedback(@Query() query: Record<string, string>) {
    return this.service.complaints({ ...query, cities: this.parseCities(query.cities || query.city), dealerIds: this.parseIds(query.dealerIds), branchIds: this.parseIds(query.branchIds) });
  }
  @Patch('complaints/:id/status') complaintStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.updateComplaintStatus(Number(id), body.status);
  }
  @Patch('feedback/:id/status') feedbackStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.updateComplaintStatus(Number(id), body.status);
  }

  private parseCities(value?: string) {
    return value ? value.split(',').map((city) => city.trim()).filter(Boolean) : [];
  }
  private parseIds(value?: string) {
    return value ? value.split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0) : [];
  }
}
