import { z } from 'zod';

/**
 * Zod schema for the `:trusted_device_id` path param on
 * `DELETE /api/v1/auth/me/trusted-devices/{trusted_device_id}` (change-sign-in TD7): the strict
 * `tdv_`-prefixed public id `GET /auth/me/trusted-devices` answers, never the cookie or its hash.
 */
export const trustedDeviceIdParamsDto = z
  .object({
    trusted_device_id: z
      .string()
      .trim()
      .regex(/^tdv_[a-z0-9]{21}$/),
  })
  .strict();
/** Inferred input type of {@link trustedDeviceIdParamsDto}. */
export type TrustedDeviceIdParamsInput = z.infer<typeof trustedDeviceIdParamsDto>;
