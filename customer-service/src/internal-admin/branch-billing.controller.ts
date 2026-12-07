import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InternalServiceGuard } from './internal-service.guard';

type DetailKind = 'expiring' | 'suspended';
type ReportInput = {
  branchIds: number[];
  dealerId?: number | null;
  cities?: string[];
  asOf: string;
  windowEnd: string;
  kind?: DetailKind;
  page?: number;
};

@Controller('internal/admin/branch-billing')
@UseGuards(InternalServiceGuard)
export class BranchBillingController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  async report(@Body() input: ReportInput) {
    const now = new Date(input.asOf);
    const windowEnd = new Date(input.windowEnd);
    if (!Array.isArray(input.branchIds) || !input.branchIds.length ||
        input.branchIds.some((id) => !Number.isSafeInteger(id) || id < 1) ||
        (input.dealerId != null && (!Number.isSafeInteger(input.dealerId) || input.dealerId < 1)) ||
        !Number.isFinite(now.getTime()) || !Number.isFinite(windowEnd.getTime()) || windowEnd <= now ||
        (input.kind && !['expiring', 'suspended'].includes(input.kind))) {
      throw new BadRequestException('Invalid branch report scope or date range');
    }

    const expiring = Prisma.sql`c.status = 'active' AND c.expires_at > ${now} AND c.expires_at < ${windowEnd}`;
    const suspended = Prisma.sql`c.status = 'suspended'`;
    const dealerScope = input.dealerId === null ? Prisma.sql`AND c.dealer_id IS NULL`
      : input.dealerId === undefined ? Prisma.empty : Prisma.sql`AND c.dealer_id = ${input.dealerId}`;
    const scope = Prisma.sql`
      c.branch_id IN (${Prisma.join(input.branchIds)})
      ${dealerScope}
      ${input.cities?.length ? Prisma.sql`AND c.city IN (${Prisma.join(input.cities)})` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM connection_requests r WHERE r.customer_id = c.id AND r.activated_at IS NULL
      )
    `;

    if (input.kind) {
      const page = input.page ?? 1;
      if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw new BadRequestException('Invalid page');
      const criteria = { expiring, suspended }[input.kind];
      const order = input.kind === 'suspended' ? Prisma.sql`c.full_name, c.id` : Prisma.sql`c.expires_at, c.id`;
      const pageSize = 20;
      const [items, count] = await this.prisma.$transaction([
        this.prisma.$queryRaw`
          SELECT c.id, c.branch_id AS branchId, c.full_name AS customerName,
                 c.expires_at AS expiresAt
          FROM customers c WHERE ${scope} AND (${criteria})
          ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
        `,
        this.prisma.$queryRaw<{ total: bigint }[]>`
          SELECT COUNT(*) AS total FROM customers c WHERE ${scope} AND (${criteria})
        `,
      ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
      return { items, page, pageSize, total: Number(count[0].total) };
    }

    const [branches, trend] = await this.prisma.$transaction([
      this.prisma.$queryRaw<{ branchId: number; subscribers: bigint; expiring: bigint; suspended: bigint }[]>`
        SELECT c.branch_id AS branchId, COUNT(*) AS subscribers, COUNT(CASE WHEN ${expiring} THEN 1 END) AS expiring,
               COUNT(CASE WHEN ${suspended} THEN 1 END) AS suspended
        FROM customers c WHERE ${scope} GROUP BY c.branch_id
      `,
      this.prisma.$queryRaw<{ day: string; count: bigint }[]>`
        SELECT DATE_FORMAT(DATE_ADD(c.expires_at, INTERVAL 5 HOUR), '%Y-%m-%d') AS day, COUNT(*) AS count
        FROM customers c WHERE ${scope} AND (${expiring})
        GROUP BY day ORDER BY day
      `,
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return {
      branches: branches.map(({ branchId, subscribers, expiring, suspended }) => ({
        branchId, subscribers: Number(subscribers), expiring: Number(expiring), suspended: Number(suspended),
      })),
      trend: trend.map(({ day, count }) => ({ day, count: Number(count) })),
    };
  }
}
