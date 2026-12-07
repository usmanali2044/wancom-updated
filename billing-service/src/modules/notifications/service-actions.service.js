import { prisma } from '../../db/prisma.js';
import { patchServiceStatus, postRenewalApplied } from '../../integrations/customer-service.client.js';
import { notifyCustomer } from '../../integrations/notification.client.js';
import { writeAudit } from '../../lib/audit.js';

export async function queueServiceAction({ customerId, action, reason, invoiceId = null }) {
  const recent = await prisma.serviceAction.findFirst({
    where: {
      customerId: Number(customerId),
      action,
      status: { in: ['pending', 'succeeded'] },
      createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
      ...(invoiceId ? { invoiceId: Number(invoiceId) } : {}),
    },
    orderBy: { createdAt: 'desc' },
  });
  if (recent) return recent;

  return prisma.serviceAction.create({
    data: {
      customerId: Number(customerId),
      action,
      reason,
      invoiceId: invoiceId == null ? null : Number(invoiceId),
      status: 'pending',
    },
  });
}

export async function processServiceAction(actionRow) {
  if (actionRow.status === 'succeeded') return actionRow;
  const activating = actionRow.action === 'activate';
  try {
    let applied = true;
    if (activating) {
      await postRenewalApplied(actionRow.customerId, {
        invoiceId: actionRow.invoiceId,
        reason: actionRow.reason,
      });
    } else {
      const result = await patchServiceStatus(actionRow.customerId, {
        status: 'suspended',
        invoiceId: actionRow.invoiceId,
        reason: actionRow.reason,
        source: 'billing-service',
      });
      applied = result.applied !== false;
    }

    return await prisma.$transaction(async (tx) => {
      const updated = await tx.serviceAction.updateMany({
        where: { id: actionRow.id, status: { not: 'succeeded' } },
        data: { status: 'succeeded', attemptCount: { increment: 1 }, processedAt: new Date(), lastError: null },
      });
      if (updated.count) {
        if (applied) {
          if (actionRow.invoiceId) {
            await tx.invoice.update({
              where: { id: actionRow.invoiceId },
              data: activating
                ? { radiusSuspended: false, radiusReactivatedAt: new Date() }
                : { radiusSuspended: true, radiusSuspendedAt: new Date() },
            });
          }
          const profile = await tx.billingProfile.findUnique({ where: { customerId: actionRow.customerId } });
          await notifyCustomer({
            customerId: actionRow.customerId,
            invoiceId: actionRow.invoiceId,
            template: activating ? 'service_activated' : 'service_suspended',
            email: profile?.email,
            message: activating
              ? 'Your WANCOM service has been activated / renewed after payment.'
              : 'Your WANCOM service has been suspended due to unpaid overdue dues.',
          }, tx);
        }
        await writeAudit({
          action: `service_${actionRow.action}_succeeded`,
          entityType: 'service_action',
          entityId: actionRow.id,
          safeMetadataJson: { customerId: actionRow.customerId, invoiceId: actionRow.invoiceId, applied },
        }, tx);
      }
      return tx.serviceAction.findUniqueOrThrow({ where: { id: actionRow.id } });
    });
  } catch (error) {
    const lastError = (error.message || 'unknown').slice(0, 480);
    const failed = await prisma.serviceAction.updateMany({
      where: { id: actionRow.id, status: { not: 'succeeded' } },
      data: { status: 'failed', attemptCount: { increment: 1 }, lastError },
    });
    if (failed.count) {
      await writeAudit({
        action: `service_${actionRow.action}_failed`,
        entityType: 'service_action',
        entityId: actionRow.id,
        safeMetadataJson: { customerId: actionRow.customerId, error: lastError },
      });
    }
    return prisma.serviceAction.findUniqueOrThrow({ where: { id: actionRow.id } });
  }
}

export async function retryPendingServiceActions({ limit = 50 } = {}) {
  const pending = await prisma.serviceAction.findMany({
    where: {
      OR: [
        { status: 'pending' },
        { status: 'failed', attemptCount: { lt: 8 } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  const results = [];
  for (const row of pending) {
    results.push(await processServiceAction(row));
  }
  return { processed: results.length, results };
}

export async function enforceServiceStatus() {
  const now = new Date();
  const overdue = await prisma.invoice.findMany({
    where: {
      status: 'overdue',
      dueAt: { lte: now },
      onboardingCustomerId: null,
      radiusSuspended: false,
      balanceDue: { gt: 0 },
    },
  });

  for (const invoice of overdue) {
    await queueServiceAction({
      customerId: invoice.customerId,
      action: 'suspend',
      reason: `Payment overdue for invoice ${invoice.invoiceNumber}`,
      invoiceId: invoice.id,
    });
  }
  await retryPendingServiceActions();
  return { queued: overdue.length };
}
