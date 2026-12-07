import { z } from 'zod';

import { database } from './shared';

export const seekdbSourceSchema = z.object({ type: z.literal('seekdb'), options: database }).strict();
