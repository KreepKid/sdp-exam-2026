import { Router } from 'express';
import { z } from 'zod';
import { SERVICES } from '@arl/shared';
import { toWire } from '../core/errors.js';

const timestamp = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const cursorSchema = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/), observedAt: timestamp });
const querySchema = z.object({
  service: z.enum(SERVICES),
  from: timestamp,
  to: timestamp,
  entityId: z.string().max(128).optional(),
  kind: z.enum(['telemetry', 'state', 'events']).optional(),
  stream: z.string().max(128).optional(),
  scanId: z.string().max(128).optional(),
  direction: z.enum(['forward', 'backward']).default('forward'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  cursor: z.string().max(1024).optional(),
}).refine((query) => query.to > query.from && query.to - query.from <= 7 * 86400000,
  'Replay windows must be positive and at most seven days.');

export function buildReplayQuery(raw) {
  const query = querySchema.parse(raw);
  const ascending = query.direction === 'forward';
  const comparison = ascending ? 'gt' : 'lt';
  const where = {
    service: query.service,
    observedAt: { gte: query.from, lt: query.to },
    ...Object.fromEntries(['entityId', 'kind', 'stream', 'scanId']
      .filter((key) => query[key] !== undefined).map((key) => [key, query[key]])),
  };
  if (query.cursor) {
    let decoded;
    try { decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')); }
    catch { decoded = null; }
    const cursor = cursorSchema.parse(decoded);
    where.OR = [
      { observedAt: { [comparison]: cursor.observedAt } },
      { observedAt: cursor.observedAt, id: { [comparison]: cursor.id } },
    ];
  }
  return { limit: query.limit, args: { where,
    orderBy: [{ observedAt: ascending ? 'asc' : 'desc' }, { id: ascending ? 'asc' : 'desc' }],
    take: query.limit + 1 } };
}

export function createReplayRouter(prisma) {
  const router = Router();
  router.get('/', async (req, res) => {
    const { args, limit } = buildReplayQuery(req.query);
    const records = await prisma.telemetryRecord.findMany(args);
    const rows = records.slice(0, limit);
    const last = rows.at(-1);
    const nextCursor = records.length > limit && last
      ? Buffer.from(JSON.stringify({ id: last.id, observedAt: last.observedAt })).toString('base64url') : null;
    res.json({ records: toWire(rows), nextCursor });
  });
  return router;
}
