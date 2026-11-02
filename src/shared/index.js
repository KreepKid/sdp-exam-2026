export const SERVICES = Object.freeze(['rta', 'mhe', 'owt']);

export const EVENTS = Object.freeze({
  SYNC: 'shell:sync',
  STATUS: 'shell:status',
  TELEMETRY: 'telemetry:live',
  STATE: 'state:live',
  TOPOLOGY: 'service:topology',
  EVENT: 'service:event',
  ALERT: 'alert:updated',
  ACKNOWLEDGE_ALERT: 'alert:acknowledge',
  RESOLVE_ALERT: 'alert:resolve',
  CONTROL: 'service:control',
  COMMAND_ACK: 'command:ack',
});

// MQTT command acknowledgments are distinct from platform alert acknowledgments.
export const COMMAND_STATES = Object.freeze([
  'accepted', 'rejected', 'in_progress', 'completed', 'failed',
]);
