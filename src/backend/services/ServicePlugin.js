import { z } from 'zod';

export const identifier = z.string().regex(/^[a-z][a-z0-9_-]{0,127}$/);

// Plugins own service semantics, never infrastructure connections.
export class ServicePlugin {
  constructor(id, controls) {
    this.id = id;
    this.controls = new Map(Object.entries(controls));
  }

  normalize({ kind, stream, topic, payload }) {
    return {
      service: this.id,
      entityId: payload.entity,
      kind,
      stream,
      topic,
      observedAt: new Date(payload.ts),
      receivedAt: new Date(),
      sequence: payload.seq ?? null,
      scanId: typeof payload.scan_id === 'string' ? z.string().max(128).parse(payload.scan_id) : null,
      payload,
    };
  }

  validateControl(entityId, control, value) {
    identifier.parse(entityId);
    const definition = this.controls.get(control);
    if (!definition) throw new Error('Unknown control');
    definition.target.parse(entityId);
    return definition.value.parse(value);
  }

  async start() {}
  async stop() {}
}
