import { Body, Controller, Get, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { InternalServiceGuard } from '../internal-admin/internal-service.guard';
import { SupportService } from './support.service';

class MessageBody {
  @IsString() @Matches(/^[\s\S]*\S[\s\S]*$/) @MaxLength(1500) text: string;
  @IsString() @Matches(/^[a-zA-Z0-9_-]{8,64}$/) key: string;
}

class VisitBody { @IsOptional() @IsBoolean() networkIssue?: boolean; }

class RatingBody {
  @IsOptional() @IsInt() @Min(1) @Max(5) rating?: number;
}

class StaffReplyBody {
  @IsString() @Matches(/^[\s\S]*\S[\s\S]*$/) @MaxLength(1500) text: string;
}
class ReopenBody { @IsString() @MinLength(5) @MaxLength(1500) reason: string; }
class QueueBody { @IsOptional() @IsArray() @IsInt({ each: true }) @Min(1, { each: true }) branchIds?: number[]; }

@Controller('api/customer/me/support')
@UseGuards(JwtAuthGuard)
export class CustomerSupportController {
  constructor(private readonly support: SupportService) {}
  @Get() list(@Req() req: { user: { sub: number } }) { return this.support.list(req.user.sub); }
  @Get(':id') get(@Req() req: { user: { sub: number } }, @Param('id', ParseIntPipe) id: number) { return this.support.get(req.user.sub, id); }
  @Post() create(@Req() req: { user: { sub: number } }, @Body() body: MessageBody) { return this.support.create(req.user.sub, body); }
  @Post(':id/messages') send(@Req() req: { user: { sub: number } }, @Param('id', ParseIntPipe) id: number, @Body() body: MessageBody) {
    return this.support.send(req.user.sub, id, body);
  }
  @Post(':id/visit') visit(@Req() req: { user: { sub: number } }, @Param('id', ParseIntPipe) id: number, @Body() body: VisitBody) { return this.support.visit(req.user.sub, id, body.networkIssue); }
  @Post(':id/reopen') reopen(@Req() req: { user: { sub: number } }, @Param('id', ParseIntPipe) id: number, @Body() body: ReopenBody) { return this.support.reopen(req.user.sub, id, body.reason); }
  @Post(':id/resolve') resolve(@Req() req: { user: { sub: number } }, @Param('id', ParseIntPipe) id: number, @Body() body: RatingBody) {
    return this.support.resolve(req.user.sub, id, body.rating);
  }
}

@Controller('internal/admin/support')
@UseGuards(InternalServiceGuard)
export class InternalSupportController {
  constructor(private readonly support: SupportService) {}
  @Get() list() { return this.support.queue(); }
  @Get('dispatch-queue') dispatchQueue() { return this.support.dispatchQueue(); }
  @Post('queue') queue(@Body() body: QueueBody) { return this.support.queue(body.branchIds); }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.support.fieldTicket(id); }
  @Post(':id/reply') reply(@Param('id', ParseIntPipe) id: number, @Body() body: StaffReplyBody) { return this.support.staffReply(id, body.text); }
}
