import type {
  AutomationMessage,
  AutomationMessageVersion,
} from '@/domains/app/sub-domains/automation/automation-steps.dto.js';

/**
 * Message versions (feat-automation-messages AM4, AM7, AS4): a message of the list holds either one
 * body or `versions` — 1 to 3 bodies of its kind, one drawn per run. Every reader of a body (the
 * go-live checks, the uploads, the run's saved row, the composer) takes it through
 * {@link messageVersionOf}, so a message with versions and one without read the same way.
 */

/** How many versions a message has: its `versions`, else its one body (AM7). */
export function messageVersionCount(message: AutomationMessage): number {
  return message.versions?.length ?? 1;
}

/** Whether a message holds a body field of its own beside `versions` (`versions_and_body`, M-D18). */
export function hasMessageBody(message: AutomationMessage): boolean {
  switch (message.kind) {
    case 'text':
      return (
        message.text !== undefined ||
        message.image_upload_id !== undefined ||
        message.buttons !== undefined
      );
    case 'quick_replies':
      return message.text !== undefined || message.replies !== undefined;
    case 'cards':
      return message.cards !== undefined;
    case 'image':
    case 'audio':
    case 'file':
      return message.upload_id !== undefined;
    case 'post':
      return message.media_id !== undefined;
  }
}

/**
 * The message's body for `versionNumber` (1-based): that entry of `versions`, or — with no
 * `versions` — the message's own body, whatever the number. `null` when that version is gone (a
 * live edit removed it, AS4) or the body is not complete (a draft).
 */
export function messageVersionOf({
  message,
  versionNumber,
}: {
  message: AutomationMessage;
  versionNumber: number;
}): AutomationMessageVersion | null {
  if (message.versions !== undefined) {
    const body = message.versions[versionNumber - 1];
    return body === undefined
      ? null
      : ({ kind: message.kind, ...body } as AutomationMessageVersion);
  }
  return ownBodyOf(message);
}

/** A text message's own body: its text, with its picture and buttons when set. */
function textBodyOf(
  message: Extract<AutomationMessage, { kind: 'text' }>,
): AutomationMessageVersion | null {
  if (message.text === undefined) return null;
  const body: AutomationMessageVersion = { kind: 'text', text: message.text };
  if (message.image_upload_id !== undefined) body.image_upload_id = message.image_upload_id;
  if (message.buttons !== undefined) body.buttons = message.buttons;
  return body;
}

/** A message's own body, with no `versions` (its kind's fields); `null` while it is not complete. */
function ownBodyOf(message: AutomationMessage): AutomationMessageVersion | null {
  switch (message.kind) {
    case 'text':
      return textBodyOf(message);
    case 'quick_replies':
      return message.text === undefined || message.replies === undefined
        ? null
        : { kind: 'quick_replies', text: message.text, replies: message.replies };
    case 'cards':
      return message.cards === undefined ? null : { kind: 'cards', cards: message.cards };
    case 'image':
    case 'audio':
    case 'file':
      return message.upload_id === undefined
        ? null
        : { kind: message.kind, upload_id: message.upload_id };
    case 'post':
      return message.media_id === undefined ? null : { kind: 'post', media_id: message.media_id };
  }
}

/**
 * The upload public ids a list message sends for `versionNumber` (content by reference, AU35, AM8):
 * the drawn version's files, none when that version is gone or the body is not complete.
 */
export function uploadPublicIdsOf({
  message,
  versionNumber,
}: {
  message: AutomationMessage;
  versionNumber: number;
}): string[] {
  const version = messageVersionOf({ message, versionNumber });
  if (version === null) return [];
  switch (version.kind) {
    case 'text':
      return version.image_upload_id === undefined ? [] : [version.image_upload_id];
    case 'image':
    case 'audio':
    case 'file':
      return [version.upload_id];
    case 'cards':
      return version.cards.flatMap((card) =>
        card.image_upload_id === undefined ? [] : [card.image_upload_id],
      );
    case 'quick_replies':
    case 'post':
      return [];
  }
}
