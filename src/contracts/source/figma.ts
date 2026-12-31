import { z } from 'zod';

export const figmaOptionsSchema = z
  .object({
    /** Figma file key, branch key, or a figma.com design/file/proto/board URL. */
    file: z.string().trim().min(1).max(2000),
    /** Personal or plan access token; overrides FIGMA_TOKEN. */
    token: z.string().trim().min(1).optional(),
    /** Read comment threads. Default true. */
    includeComments: z.boolean().optional(),
    /** Read version history. Default true. */
    includeVersions: z.boolean().optional(),
    /** Maximum nodes in the document snapshot. Default 50,000. */
    maxNodes: z.number().int().min(1).max(200000).optional(),
    /** Maximum comments in one read. Default 10,000. */
    maxComments: z.number().int().min(1).max(50000).optional(),
    /** Maximum versions across paginated history. Default 500. */
    maxVersions: z.number().int().min(1).max(5000).optional(),
    /** Whole-load deadline including pagination and retries. Default 60,000 ms. */
    timeoutMs: z.number().int().min(1).max(110000).optional(),
    /** Retries for transient failures only, 0-5. Default 2. */
    maxRetries: z.number().int().min(0).max(5).optional(),
  })
  .strict();

export const figmaSourceSchema = z.object({ type: z.literal('figma'), options: figmaOptionsSchema }).strict();