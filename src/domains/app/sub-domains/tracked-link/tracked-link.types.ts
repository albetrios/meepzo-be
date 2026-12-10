import type { TrackedLinkClickClient } from './tracked-link-click/tracked-link-click.constants.js';

/** The part of a tracked link the redirect needs (routes-final § 1.A.3). */
export interface TrackedLinkForOpen {
  /** `app.tracked_links.id`. */
  id: number;
  organizationId: number;
  /** The stored owner URL — the only place the redirect ever sends (§ 1.10). */
  targetUrl: string;
}

/** One open of a tracked link, as the redirect records it (TL6). */
export interface TrackedLinkOpenInput {
  /** The code from the path — any string; a malformed one is a 404 without a database read. */
  code: string;
  /** `true` for a `HEAD` request (never counted). */
  isHeadRequest: boolean;
  /** The `User-Agent` header, when sent. */
  userAgent: string | undefined;
  /** The client address (the rate-limit key's source). */
  ipAddress: string;
}

/** What the redirect answers: where to send the person. */
export interface TrackedLinkOpenResult {
  targetUrl: string;
  /** Whether this open was stored, and how (TL6, TL7) — for tests and logs only. */
  recorded: { client: TrackedLinkClickClient; isCounted: boolean } | null;
}
