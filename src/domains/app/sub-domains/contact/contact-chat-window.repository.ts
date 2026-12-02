import { type SQL, sql } from 'drizzle-orm';
import { CONTACT_AD_CHAT_WINDOW_MS, CONTACT_CHAT_WINDOW_MS } from './contact.constants.js';

/** The two windows as interval literals (the SQL side of the rule). */
const CHAT_WINDOW_INTERVAL = sql.raw(`make_interval(secs => ${CONTACT_CHAT_WINDOW_MS / 1000})`);
const AD_CHAT_WINDOW_INTERVAL = sql.raw(
  `make_interval(secs => ${CONTACT_AD_CHAT_WINDOW_MS / 1000})`,
);

/**
 * The window's end in SQL (AW3), over an activity row's two columns: `greatest` of both ends — a
 * missing one is skipped; `NULL` when both are.
 */
export function contactChatWindowEndsAtSql({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
}: {
  lastDirectMessageReceivedAt: SQL;
  adConversationStartedAt: SQL;
}): SQL {
  return sql`greatest(${lastDirectMessageReceivedAt} + ${CHAT_WINDOW_INTERVAL}, ${adConversationStartedAt} + ${AD_CHAT_WINDOW_INTERVAL})`;
}

/**
 * Whether the window is open at `at` (default `now()`) in SQL (AW3) — written as two range tests on
 * the columns (an index serves the OR only when both columns have one; read by the activity row's
 * key, it is a filter).
 */
export function contactChatWindowOpenSql({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
  at = sql`now()`,
}: {
  lastDirectMessageReceivedAt: SQL;
  adConversationStartedAt: SQL;
  at?: SQL;
}): SQL {
  return sql`(${lastDirectMessageReceivedAt} > ${at} - ${CHAT_WINDOW_INTERVAL} OR ${adConversationStartedAt} > ${at} - ${AD_CHAT_WINDOW_INTERVAL})`;
}

/**
 * Whether the window is closing at `at` in SQL (fix-automation-leftovers L-D5): it is still open and
 * its end — the later of the 24-hour and the ad window, the one rule — is at most `leadMilliseconds`
 * after `at`. The team inbox's window-closing notice and route 155's `is_window_closing` share it.
 */
export function contactChatWindowClosingSql({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
  at,
  leadMilliseconds,
}: {
  lastDirectMessageReceivedAt: SQL;
  adConversationStartedAt: SQL;
  at: SQL;
  leadMilliseconds: number;
}): SQL {
  return sql`(${contactChatWindowOpenSql({ lastDirectMessageReceivedAt, adConversationStartedAt, at })}
    AND ${contactChatWindowEndsAtSql({ lastDirectMessageReceivedAt, adConversationStartedAt })}
      <= ${at} + make_interval(secs => ${leadMilliseconds / 1000}))`;
}
