import { z } from 'zod';
import { ServicePlugin } from '../ServicePlugin.js';

const room = z.enum(['quarters-1', 'quarters-2', 'quarters-3', 'quarters-4', 'quarters-5',
  'common', 'lab', 'hydroponics', 'airlock']);
const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
const number = (min, max) => z.number().finite().min(min).max(max);

export class MheService extends ServicePlugin {
  constructor() {
    super('mhe', {
      adjust_temperature: { target: room, value: number(285, 300) },
      adjust_humidity: { target: room, value: number(20, 80) },
      ventilation: { target: room, value: number(0, 400) },
      environmental_systems: { target: room, value: z.boolean() },
      seal_room: { target: room, value: z.boolean() },
      lighting_schedule: { target: room, value: z.object({
        start: time, end: time, level_lux: number(0, 30000),
      }).strict() },
      crew_wellness_check: { target: z.string().regex(/^crew-[1-5]$/), value: z.literal(true) },
      cycle_airlock: { target: z.literal('airlock'), value: z.enum(['pressurise', 'depressurise']) },
      irrigation_schedule: { target: z.literal('hydroponics'), value: z.object({
        start: time, end: time, volume_l: number(0, 120),
      }).strict() },
    });
  }

  validateControl(entityId, control, value) {
    const validated = super.validateControl(entityId, control, value);
    if (control === 'lighting_schedule' && entityId !== 'hydroponics' && validated.level_lux > 1000) {
      throw new Error('Room lighting limit exceeded');
    }
    return validated;
  }
}
