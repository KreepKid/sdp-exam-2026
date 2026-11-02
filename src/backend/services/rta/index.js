import { z } from 'zod';
import { ServicePlugin } from '../ServicePlugin.js';

const dish = z.string().regex(/^dish-(00[1-9]|0[1-9][0-9]|100)$/);
const subarray = z.string().regex(/^[a-z][a-z0-9-]{0,15}$/)
  .refine((value) => value !== 'global' && !value.startsWith('dish-'));
const number = (min, max) => z.number().finite().min(min).max(max);

export class RtaService extends ServicePlugin {
  constructor() {
    super('rta', {
      start_scan: { target: subarray, value: z.literal(true) },
      pause_scan: { target: subarray, value: z.literal(true) },
      cancel_scan: { target: subarray, value: z.literal(true) },
      schedule_scan: { target: subarray, value: z.number().int().nonnegative().safe() },
      set_target: { target: subarray, value: z.union([
        z.string().regex(/^tgt-[a-z]{3}$/),
        z.object({ ra_rad: number(0, 2 * Math.PI), dec_rad: number(-Math.PI / 2, Math.PI / 2),
          fov_rad: number(0.0005, 0.05) }).strict(),
      ]) },
      set_observation_frequency: { target: subarray, value: number(0.5e9, 50e9) },
      assign_subarray: { target: dish, value: subarray },
      adjust_azimuth: { target: dish, value: number(0, 2 * Math.PI) },
      adjust_elevation: { target: dish, value: number(0.0873, 1.5708) },
      enable_dish: { target: dish, value: z.boolean() },
      stow_dish: { target: dish, value: z.boolean() },
      request_recalibration: { target: dish, value: z.literal(true) },
    });
  }
}
