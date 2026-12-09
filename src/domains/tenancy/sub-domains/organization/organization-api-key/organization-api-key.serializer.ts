import type {
  OrganizationApiKeyRow,
  OrganizationApiKeyOutput,
} from './organization-api-key.types.js';

/**
 * Maps an {@link OrganizationApiKeyRow} to the public
 * {@link OrganizationApiKeyOutput}. Drops the secret hash and the audit
 * columns; exposes the displayable `key_prefix`, the stored `scopes`
 * (change-sign-in AK5 — permission codes are not secrets), ISO timestamps,
 * and the organization's public id. The one API-key shape: create, rotate,
 * update, list and get all return it.
 */
export function serializeOrganizationApiKey({
  row,
  organization_public_id,
}: {
  row: OrganizationApiKeyRow;
  organization_public_id: string;
}): OrganizationApiKeyOutput {
  return {
    id: row.public_id,
    organization_id: organization_public_id,
    name: row.name,
    key_prefix: row.key_prefix,
    scopes: row.scopes,
    last_used_at: row.last_used_at?.toISOString() ?? null,
    expires_at: row.expires_at?.toISOString() ?? null,
    status: row.status,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}
