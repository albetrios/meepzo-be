import { z } from 'zod';
import {
  AUTOMATION_HELLO_WAITS,
  AUTOMATION_MESSAGE_CONDITIONS,
  AUTOMATION_TAGS_WHEN_VALUES,
} from './automation.constants.js';
import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';

/**
 * The `steps` object of an automation (feat-instagram-dm-sending routes-final § 4.A AU8, plan
 * §18.5): what it sends — the hello, the follow ask, the email and phone asks, the message list
 * (7 kinds) and the tags. One zod schema at the **every-save** level (AU9): types, kinds and the
 * object shape only, every part optional, so a draft may hold anything (D28); the completeness and
 * the limits (counts, lengths, bytes, waits, `https://`, files) are the go-live **content** checks
 * of `automation.validator.ts` (`listAutomationContentProblems`), each answered with its step path.
 *
 * @remarks
 * The JSON is at most `AUTOMATION_STEPS_MAX_BYTES` (64 KB) — the DTO's refine and
 * `chk_automations_steps`. Files are upload public ids (`upl_…`); the go-live check reads each
 * through the upload domain's usable-file read (P34, D58).
 */

/** A text field of a step: any string at save (the go-live check reads its length). */
const stepTextSchema = z.string();

/** An upload public id (`upl_…`). */
const uploadPublicIdSchema = z
  .string()
  .regex(publicIdPatternFor('upload'), 'errors:validation.invalidPublicId');

/** One hello button: a title and `next` (sends the next step) or `link` with its `url`. */
export const automationHelloButtonSchema = z
  .object({
    title: stepTextSchema,
    action: z.enum(['next', 'link']),
    url: z.string().optional(),
  })
  .strict();

/** One hello version: its text and its buttons. */
export const automationHelloVersionSchema = z
  .object({ text: stepTextSchema, buttons: z.array(automationHelloButtonSchema) })
  .strict();

/**
 * `steps.hello` — "Say hello first" (D30): on, nudge, versions, and its `wait` (`now` · `human` ·
 * `slow`, feat-automation-messages AM6; absent → `now`).
 */
export const automationHelloStepSchema = z
  .object({
    on: z.boolean(),
    nudge: z.boolean().optional(),
    versions: z.array(automationHelloVersionSchema),
    wait: z.enum(AUTOMATION_HELLO_WAITS).optional(),
  })
  .strict();

/** One follow-ask version: its text and the two button titles. */
export const automationFollowVersionSchema = z
  .object({
    text: stepTextSchema,
    profile_button_title: stepTextSchema,
    following_button_title: stepTextSchema,
  })
  .strict();

/** `steps.follow` — "Ask to follow" (D31). */
export const automationFollowStepSchema = z
  .object({ on: z.boolean(), versions: z.array(automationFollowVersionSchema) })
  .strict();

/** `steps.email` / `steps.phone` — the PRO asks (D31, D35): on, wordings. */
export const automationQuestionStepSchema = z
  .object({ on: z.boolean(), wordings: z.array(stepTextSchema) })
  .strict();

/** `steps.tags` — "Tag them" (D45); `when` — after the message went (AL8, optional on input). */
export const automationTagsStepSchema = z
  .object({
    on: z.boolean(),
    list: z.array(stepTextSchema),
    when: z.enum(AUTOMATION_TAGS_WHEN_VALUES).optional(),
  })
  .strict();

/** The fields every message of the list has: its wait and its condition (`always` · `no_reply`, AM5). */
const messageCommonShape = {
  wait_minutes: z.number().int().min(0),
  condition: z.enum(AUTOMATION_MESSAGE_CONDITIONS).optional(),
};

/** One link button of a text message. */
const linkButtonSchema = z.object({ title: stepTextSchema, url: z.string() }).strict();

/** One card of a cards message. */
const cardSchema = z
  .object({
    image_upload_id: uploadPublicIdSchema.optional(),
    title: stepTextSchema,
    subtitle: stepTextSchema.optional(),
    url: z.string().optional(),
    button_title: stepTextSchema.optional(),
  })
  .strict();

/**
 * Each kind's body — what one version of a message holds (feat-automation-messages AM4): the text
 * and its picture and buttons, the file, the cards, the quick replies or the post.
 */
const textBodySchema = z
  .object({
    text: stepTextSchema,
    image_upload_id: uploadPublicIdSchema.optional(),
    buttons: z.array(linkButtonSchema).optional(),
  })
  .strict();
const fileBodySchema = z.object({ upload_id: uploadPublicIdSchema }).strict();
const cardsBodySchema = z.object({ cards: z.array(cardSchema) }).strict();
const quickRepliesBodySchema = z
  .object({ text: stepTextSchema, replies: z.array(stepTextSchema) })
  .strict();
const postBodySchema = z
  .object({ media_id: z.union([z.literal('newest'), z.string().regex(INSTAGRAM_ID_REGEX)]) })
  .strict();

/**
 * One message of its kind: its wait, its condition, and either one body (the body's fields on the
 * message) or `versions` — 1 to 3 bodies of the same kind, one drawn per run (AM4, M-D18). Every
 * body field is optional at save (a draft, D28); go-live asks for exactly one of the two.
 */
function messageOfKind<Kind extends string, Body extends z.ZodRawShape>({
  kind,
  body,
}: {
  kind: Kind;
  body: z.ZodObject<Body>;
}) {
  return z
    .object({
      kind: z.literal(kind),
      ...messageCommonShape,
      ...body.partial().shape,
      versions: z.array(body).optional(),
    })
    .strict();
}

/** One message of `steps.messages[]`, by its kind (plan §18.5). */
export const automationMessageSchema = z.discriminatedUnion('kind', [
  messageOfKind({ kind: 'text', body: textBodySchema }),
  messageOfKind({ kind: 'image', body: fileBodySchema }),
  messageOfKind({ kind: 'cards', body: cardsBodySchema }),
  messageOfKind({ kind: 'quick_replies', body: quickRepliesBodySchema }),
  messageOfKind({ kind: 'audio', body: fileBodySchema }),
  messageOfKind({ kind: 'file', body: fileBodySchema }),
  messageOfKind({ kind: 'post', body: postBodySchema }),
]);

/**
 * One message with one body in place — the version a run drew, or the message's own body (AM7,
 * AS4): what the checks, the uploads and the composer read.
 */
export type AutomationMessageVersion =
  | ({ kind: 'text' } & z.infer<typeof textBodySchema>)
  | ({ kind: 'image' | 'audio' | 'file' } & z.infer<typeof fileBodySchema>)
  | ({ kind: 'cards' } & z.infer<typeof cardsBodySchema>)
  | ({ kind: 'quick_replies' } & z.infer<typeof quickRepliesBodySchema>)
  | ({ kind: 'post' } & z.infer<typeof postBodySchema>);

/**
 * `steps` — the automation's one object of what it sends (AU8). Every part optional (a draft, D28);
 * strict, so an unknown part is a `400`.
 */
export const automationStepsSchema = z
  .object({
    hello: automationHelloStepSchema.optional(),
    follow: automationFollowStepSchema.optional(),
    email: automationQuestionStepSchema.optional(),
    phone: automationQuestionStepSchema.optional(),
    messages: z.array(automationMessageSchema).optional(),
    tags: automationTagsStepSchema.optional(),
  })
  .strict();

/** The parsed `steps` object as stored in `app.automations.steps`. */
export type AutomationSteps = z.infer<typeof automationStepsSchema>;

/** One message of {@link AutomationSteps}. */
export type AutomationMessage = z.infer<typeof automationMessageSchema>;

/** The hello step of {@link AutomationSteps}. */
export type AutomationHelloStep = z.infer<typeof automationHelloStepSchema>;

/** The follow step of {@link AutomationSteps}. */
export type AutomationFollowStep = z.infer<typeof automationFollowStepSchema>;

/** The email or phone step of {@link AutomationSteps}. */
export type AutomationQuestionStep = z.infer<typeof automationQuestionStepSchema>;
