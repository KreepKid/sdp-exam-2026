import { z } from 'zod';
import { EVENTS, SERVICES } from '@arl/shared';
import { researcherCode } from '../security/ResearcherVerifier.js';
import { ActionError, publicError, toWire } from '../core/errors.js';

const service = z.enum(SERVICES);
const controlRequest = z.object({
  service, entityId: z.string().min(1).max(128), control: z.string().min(1).max(128),
  value: z.unknown().refine((value) => value !== undefined), researcherCode,
}).strict();
const alertRequest = z.object({
  service, externalId: z.string().min(1).max(128), revision: z.number().int().positive(), researcherCode,
}).strict();
const resolveRequest = alertRequest.extend({
  resolution: z.string().trim().min(3).max(2000),
}).strict();

export function registerSocketHandlers(shell) {
  const attempts = new Map();
  const inFlight = new Set();
  const prune = setInterval(() => {
    for (const [key, value] of attempts) if (value.until < Date.now()) attempts.delete(key);
  }, 60000);
  prune.unref();

  function consume(address) {
    const now = Date.now();
    const bucket = attempts.get(address) ?? { count: 0, until: now + 60000 };
    if (bucket.until < now) Object.assign(bucket, { count: 0, until: now + 60000 });
    if (attempts.size >= 10000 && !attempts.has(address)) throw new ActionError('busy', 'Server is busy.', 503);
    attempts.set(address, bucket);
    if (++bucket.count > 20) throw new ActionError('rate_limited', 'Too many actions. Wait one minute.', 429);
  }

  shell.io.on('connection', (socket) => {
    const handle = (event, schema, action) => socket.on(event, (input, reply) => {
      if (typeof reply !== 'function') return;
      const task = (async () => {
        try {
          if (shell.stopping) throw new ActionError('stopping', 'Server is shutting down.', 503);
          consume(socket.handshake.address);
          if (inFlight.size >= 100) throw new ActionError('busy', 'Server is busy.', 503);
          const data = schema.parse(input);
          const result = await action(data);
          reply({ ok: true, data: toWire(result) });
        } catch (error) { reply({ ok: false, error: publicError(error) }); }
      })();
      inFlight.add(task);
      void task.finally(() => inFlight.delete(task));
    });
    handle(EVENTS.SYNC, z.object({}).strict(), () => shell.snapshot());
    handle(EVENTS.CONTROL, controlRequest, (data) => shell.commands.send(data));
    handle(EVENTS.ACKNOWLEDGE_ALERT, alertRequest, (data) => shell.alerts.acknowledge(data));
    handle(EVENTS.RESOLVE_ALERT, resolveRequest, (data) => shell.alerts.resolve(data));
  });

  return async () => {
    clearInterval(prune);
    await Promise.allSettled([...inFlight]);
  };
}
