import { z } from 'zod';

/**
 * `GET /l/{tracked_link_code}` path (routes-final § 1.8): any string — the service answers 404 for
 * anything but 12 of `[a-z0-9]` without a database read, so a malformed code reads exactly like an
 * unknown one.
 */
export const trackedLinkCodeParamsDto = z.object({
  tracked_link_code: z.string().max(64),
});

/** The validated path of the redirect. */
export type TrackedLinkCodeParams = z.infer<typeof trackedLinkCodeParamsDto>;
