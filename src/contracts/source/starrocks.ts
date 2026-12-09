import { z } from 'zod';

import { database } from './shared';

export const starrocksSourceSchema = z.object({ type: z.literal('starrocks'), options: database }).strict();
