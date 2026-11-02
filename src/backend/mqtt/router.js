import { createHash } from 'node:crypto';
import { z } from 'zod';

const segment = /^[a-zA-Z0-9_-]{1,128}$/;
const envelope = z.object({
  v: z.literal(1),
  ts: z.number().int().nonnegative().max(8640000000000000),
  entity: z.string().regex(segment),
  seq: z.number().int().nonnegative().safe().optional(),
}).passthrough();
const alert = envelope.extend({
  alert_id: z.string().min(1).max(128),
  type: z.string().min(1).max(128),
  severity: z.enum(['info', 'warning', 'critical']),
  state: z.enum(['raised', 'cleared']),
  message: z.string().max(8192),
});

function validateJson(value) {
  const stack = [[value, 0]];
  while (stack.length) {
    const [item, depth] = stack.pop();
    if (depth > 32) throw new Error('Payload nesting limit exceeded');
    if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('Non-finite number');
    if (typeof item === 'string' && item.includes('\0')) throw new Error('Invalid JSONB character');
    if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        if (key.includes('\0')) throw new Error('Invalid JSONB key');
        stack.push([child, depth + 1]);
      }
    }
  }
}

export function parseTopic(topic) {
  const parts = topic.split('/');
  if (parts[0] !== 'arl' || !segment.test(parts[1] ?? '')) return null;
  const service = parts[1];
  if (parts.length === 3 && parts[2] === '$topology') return { service, kind: 'topology' };
  if (parts.length === 4 && ['events', 'ack'].includes(parts[2]) && segment.test(parts[3])) {
    return { service, kind: parts[2], stream: parts[3] };
  }
  if (parts.length === 5 && segment.test(parts[2]) && segment.test(parts[4]) &&
    ['telemetry', 'state'].includes(parts[3])) {
    return { service, entityId: parts[2], kind: parts[3], stream: parts[4] };
  }
  // Never ingest the platform's own cmd/<entity>/<control> publications.
  return null;
}

export function subscriptions(services) {
  return services.flatMap((id) => [
    `arl/${id}/$topology`, `arl/${id}/+/telemetry/+`, `arl/${id}/+/state/+`,
    `arl/${id}/events/+`, `arl/${id}/ack/+`,
  ]);
}

export function createMqttRouter({ registry, onRecord, onTopology, onAck, onTombstone,
  onInvalid = () => {}, maxPayloadBytes = 1024 * 1024 }) {
  return (topic, bytes) => {
    const route = parseTopic(topic);
    const plugin = route && registry.get(route.service);
    if (!plugin) return false;
    try {
      if (bytes.length > maxPayloadBytes) throw new Error('Payload too large');
      if (bytes.length === 0 && route.kind === 'state') {
        onTombstone(route);
        return true;
      }
      const payload = JSON.parse(bytes.toString('utf8'));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid object');
      validateJson(payload);
      if (route.kind === 'topology') { onTopology(route.service, payload); return true; }
      if (route.kind === 'ack') { onAck(route, payload); return true; }
      const parsed = (route.kind === 'events' && route.stream === 'alert' ? alert : envelope).parse(payload);
      if (route.entityId && parsed.entity !== route.entityId) throw new Error('Entity mismatch');
      if (route.kind !== 'state' && parsed.seq === undefined) throw new Error('Missing sequence');
      if (route.kind === 'state' && (parsed.item !== route.stream || !Object.hasOwn(parsed, 'value'))) {
        throw new Error('Invalid state envelope');
      }
      const record = plugin.normalize({ ...route, topic, payload: parsed });
      record.id = createHash('sha256').update(topic).update('\0').update(bytes).digest('hex');
      return onRecord(record);
    } catch {
      // Do not log raw broker data: acknowledgments can carry researcher codes.
      onInvalid();
      return false;
    }
  };
}
