import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { COMMAND_STATES } from '@arl/shared';
import { ActionError } from '../core/errors.js';
import { BatchWriter } from '../core/BatchWriter.js';

const ackSchema = z.object({
  command_id: z.string().uuid(),
  target: z.string().max(128),
  control: z.string().max(128),
  state: z.enum(COMMAND_STATES),
  progress: z.number().min(0).max(1).nullish(),
  reason: z.string().max(256).nullish(),
  detail: z.string().max(2048).nullish(),
});

export class CommandService {
  constructor({ prisma, mqtt, registry, verifier, emit }) {
    Object.assign(this, { prisma, mqtt, registry, verifier, emit });
    this.acks = new BatchWriter({
      batchSize: 100, maxRecords: 1000, maxBytes: 2 * 1024 * 1024,
      write: async (rows) => {
        const updates = await prisma.$transaction(async (tx) => {
          const changed = [];
          for (const { service, ack } of rows) {
            const statuses = ['dispatching', 'published', 'delivery_unknown', 'accepted'];
            if (ack.state !== 'accepted') statuses.push('in_progress');
            const result = await tx.command.updateMany({
              where: { id: ack.command_id, service, entityId: ack.target,
                control: ack.control, status: { in: statuses } },
              data: { status: ack.state, response: ack },
            });
            if (result.count) changed.push({ service, ...ack });
          }
          return changed;
        });
        for (const update of updates) emit(update);
      },
    });
    this.acks.start();
  }

  async send({ service, entityId, control, value, researcherCode }) {
    const plugin = this.registry.get(service);
    if (!plugin) throw new ActionError('unknown_service', 'Unknown service.');
    try { value = plugin.validateControl(entityId, control, value); }
    catch { throw new ActionError('invalid_control', 'Invalid control, target, or value for this service.'); }
    const researcher = await this.verifier.verify(researcherCode, service);
    if (!this.mqtt.connected) throw new ActionError('broker_offline', 'Broker is offline. Command was not sent.', 503);
    const commandId = randomUUID();
    await this.prisma.command.create({ data: { id: commandId, service, entityId, control, value } });
    if (!this.mqtt.connected) {
      await this.prisma.command.update({ where: { id: commandId }, data: { status: 'not_sent' } });
      throw new ActionError('broker_offline', 'Broker disconnected. Command was not sent.', 503);
    }
    // No application retries. A broker PUBACK is delivery confirmation, not service completion.
    const status = await new Promise((resolve) => {
      const timeout = setTimeout(() => resolve('delivery_unknown'), 5000);
      this.mqtt.publish(`arl/${service}/cmd/${entityId}/${control}`,
        JSON.stringify({ command_id: commandId, researcher, value }),
        { qos: 1, retain: false }, (error) => {
          clearTimeout(timeout);
          resolve(error ? 'delivery_unknown' : 'published');
        });
    });
    await this.prisma.command.updateMany({
      where: { id: commandId, status: 'dispatching' }, data: { status },
    });
    return { commandId, status };
  }

  acceptAcknowledgment(route, payload) {
    // Zod strips researcher and any other non-allowlisted fields before persistence or broadcast.
    const ack = ackSchema.parse(payload);
    if (ack.command_id !== route.stream) throw new Error('Acknowledgment topic mismatch');
    const accepted = this.acks.enqueue({ service: route.service, ack });
    if (accepted) void this.acks.flush();
    return accepted;
  }

  async close() { return this.acks.close(); }
}
