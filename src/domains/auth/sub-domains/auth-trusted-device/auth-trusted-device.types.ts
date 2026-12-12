/** A person the trusted-device calls act for: the internal id (row filter) and the public id (RLS context). */
export interface TrustedDeviceOwner {
  id: number;
  public_id: string;
}

/**
 * One live trusted device as the list answers it (change-sign-in TD2, TD3): the row without its
 * `token_hash` — which never leaves the service — plus whether it is this browser's.
 */
export interface TrustedDeviceListEntry {
  public_id: string;
  user_agent: string | null;
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date;
  /** True when the row's hash is the SHA-256 of this request's `trusted_device` cookie. */
  is_current: boolean;
}
