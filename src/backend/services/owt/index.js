import { z } from 'zod';
import { ServicePlugin } from '../ServicePlugin.js';

export class OwtService extends ServicePlugin {
  constructor() {
    super('owt', {
      enable_treatment: { target: z.literal('treatment'), value: z.boolean() },
      cleaning_rate: { target: z.literal('treatment'), value: z.number().int().min(0).max(600) },
      filter_backwash: { target: z.literal('treatment'), value: z.literal(true) },
      divert_intake: { target: z.literal('intake'), value: z.boolean() },
      storage_reserve: { target: z.literal('storage'), value: z.number().int().min(0).max(40000) },
    });
  }
}
