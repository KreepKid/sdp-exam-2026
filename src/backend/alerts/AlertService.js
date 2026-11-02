import { z } from 'zod';
import { ActionError } from '../core/errors.js';

const severityRank = { info: 0, warning: 1, critical: 2 };
export const resolutionExplanation = z.string().trim().min(3).max(2000);

// A cleared-then-raised or escalated condition re-annunciates: the earlier acknowledgment and
// resolution no longer describe the alert, so both are voided in the same update.
export function resetsAcknowledgment(previous, incoming) {
  return incoming.state === 'raised' && (previous.state === 'cleared' ||
    severityRank[incoming.severity] > severityRank[previous.severity]);
}

export class AlertService {
  constructor({ prisma, verifier, emit }) {
    Object.assign(this, { prisma, verifier, emit });
  }

  async project(tx, record) {
    const payload = record.payload;
    const key = { service: record.service, externalId: payload.alert_id };
    const where = { service_externalId: key };
    const previous = await tx.alert.findUnique({ where });
    if (previous && (previous.lastEventId === record.id || previous.observedAt > record.observedAt ||
      (previous.observedAt.getTime() === record.observedAt.getTime() && previous.payload.seq >= payload.seq))) return null;
    const data = {
      entityId: record.entityId, type: payload.type, severity: payload.severity,
      state: payload.state, message: payload.message, payload,
      observedAt: record.observedAt, lastEventId: record.id,
    };
    return tx.alert.upsert({
      where,
      create: { ...key, ...data },
      update: { ...data, revision: { increment: 1 },
        ...(previous && resetsAcknowledgment(previous, payload)
          ? { acknowledgedAt: null, acknowledgedBy: null, resolvedAt: null, resolvedBy: null, resolution: null } : {}) },
    });
  }

  async snapshot() {
    const rows = await this.prisma.alert.findMany({
      where: { OR: [{ state: 'raised' }, { acknowledgedAt: null }] },
      orderBy: [{ severity: 'desc' }, { observedAt: 'desc' }],
      take: 1001,
    });
    return { alerts: rows.slice(0, 1000), alertsTruncated: rows.length > 1000 };
  }

  // Every alert action is attributed: the code is verified, then resolved to a register name.
  async authorize(researcherCode, service) {
    await this.verifier.verify(researcherCode, service);
    return this.verifier.identify(researcherCode);
  }

  async acknowledge({ service, externalId, revision, researcherCode }) {
    const researcher = await this.authorize(researcherCode, service);
    const alert = await this.prisma.$transaction(async (tx) => {
      const result = await tx.alert.updateMany({
        where: { service, externalId, revision, acknowledgedAt: null, resolvedAt: null },
        data: { acknowledgedAt: new Date(), acknowledgedBy: researcher.name, revision: { increment: 1 } },
      });
      if (!result.count) throw new ActionError('alert_changed', 'Alert changed, was already acknowledged, or is resolved. Refresh and try again.', 409);
      return tx.alert.findUniqueOrThrow({ where: { service_externalId: { service, externalId } } });
    }, { isolationLevel: 'Serializable' });
    this.emit(alert);
    return alert;
  }

  async resolve({ service, externalId, revision, resolution, researcherCode }) {
    const explanation = resolutionExplanation.safeParse(resolution);
    if (!explanation.success) {
      throw new ActionError('resolution_required', 'A resolution explanation of 3 to 2000 characters is required.', 400);
    }
    const researcher = await this.authorize(researcherCode, service);
    const alert = await this.prisma.$transaction(async (tx) => {
      const current = await tx.alert.findUnique({ where: { service_externalId: { service, externalId } } });
      if (!current) throw new ActionError('alert_not_found', 'Alert no longer exists.', 404);
      if (current.resolvedAt) throw new ActionError('alert_resolved', 'Alert is already resolved.', 409);
      const now = new Date();
      const result = await tx.alert.updateMany({
        where: { service, externalId, revision, resolvedAt: null },
        // Resolving implies ownership of an unacknowledged alert, so acknowledgment is filled in.
        data: { resolvedAt: now, resolvedBy: researcher.name, resolution: explanation.data,
          acknowledgedAt: current.acknowledgedAt ?? now,
          acknowledgedBy: current.acknowledgedAt ? current.acknowledgedBy : researcher.name,
          revision: { increment: 1 } },
      });
      if (!result.count) throw new ActionError('alert_changed', 'Alert changed or was resolved elsewhere. Refresh and try again.', 409);
      return tx.alert.findUniqueOrThrow({ where: { service_externalId: { service, externalId } } });
    }, { isolationLevel: 'Serializable' });
    this.emit(alert);
    return alert;
  }
}
