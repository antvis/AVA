import { z } from 'zod';

export const thingSpeakOptionsSchema = z.strictObject({
  channelId: z.int().positive(),
  results: z.int().min(1).max(8000).optional(),
  readApiKey: z.string().trim().min(1).optional(),
});

export const thingSpeakSourceSchema = z.strictObject({
  type: z.literal('thingspeak'),
  options: thingSpeakOptionsSchema,
});
