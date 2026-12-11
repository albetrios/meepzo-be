import { operatorQuery } from '@/tests/helpers/operator-database.js';

/** One notification email as the outbox holds it, with its recipient mapped back to the user. */
export interface NotificationEmail {
  userId: number;
  subject: string;
  dedupeKey: string;
}

/**
 * The notification emails of a type, read from `auth.mail_outbox` as the operator
 * (feat-notifications-links-tags-and-inbox NT1: the nine notice kinds are email only, so a test
 * that once read `notify.notifications` reads the outbox instead).
 *
 * @remarks
 * The outbox key is `notification:<type>:<emitter key>:<user public id>` and carries no
 * organization, so the read narrows by `type` (and the emitter key's start, when given) and maps
 * the key's last part back to the user. The subject is the notice's title; the body is scrubbed
 * once sent, so tests never read it. Ordered by user id, then outbox id.
 */
export async function readNotificationEmails({
  type,
  emitterKeyStart = '',
}: {
  type: string;
  emitterKeyStart?: string;
}): Promise<NotificationEmail[]> {
  const rows = await operatorQuery<Array<{ user_id: number; subject: string; dedupe_key: string }>>`
    SELECT u.id::int AS user_id, o.subject, o.dedupe_key
    FROM auth.mail_outbox o
    JOIN auth.users u ON split_part(o.dedupe_key, ':', -1) = u.public_id
    WHERE o.dedupe_key LIKE ${`notification:${type}:${emitterKeyStart}%`}
    ORDER BY u.id, o.id`;
  return rows.map((row) => ({
    userId: row.user_id,
    subject: row.subject,
    dedupeKey: row.dedupe_key,
  }));
}

/**
 * The internal user ids a notification type was emailed to, ascending — one id per email, so a
 * doubled email shows as a repeated id.
 *
 * @remarks
 * A thin projection of {@link readNotificationEmails}, for the common "who was told" assertion.
 */
export async function readNotificationEmailUserIds(options: {
  type: string;
  emitterKeyStart?: string;
}): Promise<number[]> {
  return (await readNotificationEmails(options)).map((email) => email.userId);
}
