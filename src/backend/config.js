import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

const integer = (fallback, min, max) => z.coerce.number().int().min(min).max(max).default(fallback);
const schema = z.object({
  DATABASE_URL: z.string().url().refine((url) => /^postgres(ql)?:\/\//.test(url)),
  PORT: integer(3001, 1, 65535),
  FRONTEND_ORIGIN: z.string().url().default('http://localhost:5173'),
  MQTT_BROKER_ADDRESS: z.string().regex(/^[a-zA-Z0-9.-]+$/).default('localhost'),
  MQTT_BROKER_PORT: integer(1883, 1, 65535),
  MQTT_BROKER_USER: z.string().default(''),
  MQTT_BROKER_PASSWORD: z.string().default(''),
  MQTT_PROTOCOL: z.enum(['mqtt', 'mqtts']).default('mqtt'),
  MQTT_CLIENT_ID: z.string().min(1).default('arl-monitor-ingestor'),
  ARL_API_URL: z.string().url().refine((url) => /^https?:\/\//.test(url)),
  ARL_API_TIMEOUT_MS: integer(5000, 100, 30000),
  BATCH_INTERVAL_MS: integer(5000, 5000, 10000),
  BATCH_SIZE: integer(1000, 1, 5000),
  MAX_BUFFER_RECORDS: integer(20000, 100, 1000000),
  MAX_BUFFER_BYTES: integer(64 * 1024 * 1024, 1024, 1024 * 1024 * 1024),
  MAX_MQTT_PAYLOAD_BYTES: integer(1024 * 1024, 1024, 16 * 1024 * 1024),
});

export function loadConfig(env = process.env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Report names, never configuration values containing credentials.
    throw new Error(`Invalid configuration: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  }
  return result.data;
}
