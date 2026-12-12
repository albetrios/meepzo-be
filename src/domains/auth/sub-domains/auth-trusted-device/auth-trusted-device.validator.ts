import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { trustedDeviceIdParamsDto } from './auth-trusted-device.dto.js';

/**
 * Validates the `:trusted_device_id` path param of
 * `DELETE /api/v1/auth/me/trusted-devices/{trusted_device_id}` against
 * {@link trustedDeviceIdParamsDto} (`^tdv_[a-z0-9]{21}$`); returns the id, or throws a
 * `ValidationError` naming `trusted_device_id`.
 */
export function validateTrustedDeviceIdParam(trustedDeviceId: string): string {
  return parseWithSchema({
    schema: trustedDeviceIdParamsDto,
    data: { trusted_device_id: trustedDeviceId },
  }).trusted_device_id;
}
