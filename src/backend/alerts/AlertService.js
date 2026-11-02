import { ActionError } from '../core/errors.js';

const severityRank = { info: 0, warning: 1, critical: 2 };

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
        ...(previous && resetsAcknowledgment(previous, payload) ? { acknowledgedAt: null } : {}) },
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

  async acknowledge({ service, externalId, revision, researcherCode }) {
    await this.verifier.verify(researcherCode, service);
    const alert = await this.prisma.$transaction(async (tx) => {
      const result = await tx.alert.updateMany({
        where: { service, externalId, revision, acknowledgedAt: null },
        data: { acknowledgedAt: new Date(), revision: { increment: 1 } },
      });
      if (!result.count) throw new ActionError('alert_changed', 'Alert changed or was already acknowledged. Refresh and try again.', 409);
      return tx.alert.findUniqueOrThrow({ where: { service_externalId: { service, externalId } } });
    }, { isolationLevel: 'Serializable' });
    this.emit(alert);
    return alert;
  }
}
