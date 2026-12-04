import { z } from 'zod';
import { optionalPhoneNumber } from '../../lib/phone.js';

const ids = z.array(z.number().int().positive());
const fields = z.object({
  username: z.string().trim().min(3).max(100).optional(),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  phone: optionalPhoneNumber,
  employeeCode: z.string().trim().max(50).optional(),
  password: z.string().min(8).optional(),
  role: z.enum(['super_admin', 'admin', 'manager', 'finance', 'noc', 'support', 'technician', 'dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent']),
  status: z.enum(['active', 'disabled']).optional(),
  dealerId: z.number().int().positive().nullable().optional(),
  allowedDealerIds: ids,
  allowedBranchIds: ids,
  locationIds: ids,
});

export const staffCreateSchema = fields.extend({
  password: z.string().min(8),
  allowedDealerIds: ids.default([]),
  allowedBranchIds: ids.default([]),
  locationIds: ids.default([]),
});

// PATCH must distinguish omitted assignments from an explicit request to clear them.
export const staffUpdateSchema = fields.partial();
