import { describe, expect, it } from 'vitest';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import {
  composeInstagramMessage,
  type InstagramComposeInput,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.js';

const steps: AutomationSteps = {
  hello: {
    on: true,
    versions: [
      {
        text: 'Hi {name}',
        buttons: [
          { title: 'Next', action: 'next' },
          { title: 'Shop', action: 'link', url: 'https://shop.example/a' },
        ],
      },
      { text: 'Plain hello', buttons: [] },
    ],
  },
  follow: {
    on: true,
    versions: [{ text: 'Follow', profile_button_title: 'Profile', following_button_title: 'Done' }],
  },
  messages: [
    {
      kind: 'text',
      wait_minutes: 0,
      versions: [
        { text: 'One', buttons: [{ title: 'Go', url: 'https://x.example/one' }] },
        { text: 'Two', buttons: [{ title: '', url: 'https://x.example/two' }] },
        { text: 'No buttons' },
      ],
    },
    {
      kind: 'cards',
      wait_minutes: 0,
      cards: [
        { title: 'For {name}', subtitle: 'Line', image_upload_id: 'upl_k7x9m2pqr4w8n1v3a1b2c' },
        { title: 'Linked', url: 'https://x.example/card', button_title: 'See' },
      ],
    },
    {
      kind: 'quick_replies',
      wait_minutes: 0,
      text: 'Pick one',
      replies: ['Yes', 'No'],
    },
  ],
};

function inputOf(message: Partial<InstagramComposeInput['message']>): InstagramComposeInput {
  return {
    message: {
      message_type: 'opening_message',
      message_number: null,
      message_kind: 'text',
      version_number: 1,
      wording_number: null,
      ...message,
    },
    steps,
    contactName: 'Riya',
    accountUsername: 'shop.account',
    buttonPayload: 'aut_x::run_y',
    newestMediaId: null,
    translate: (key) => `t:${key}`,
    // Every owner URL goes through a tracked link: the content must still keep the original.
    linkFor: ({ slot }) => `https://l.example/l/${slot}`,
  };
}

/** The composed message's `content` (A4 IX2). */
function contentOf(input: InstagramComposeInput) {
  const composed = composeInstagramMessage(input);
  if (composed.kind !== 'send') throw new Error('expected a send');
  return composed.content;
}

/** A4 routes-final § 3 IX1–IX2, IXC2: what the composer hands the result save as `sent_content`. */
describe('compose — sent content (A4 IX2)', () => {
  it('keeps the hello’s buttons with the drawn version, a link’s original URL and a tap’s kind', () => {
    expect(contentOf(inputOf({}))).toEqual({
      version_number: 1,
      buttons: [
        { title: 'Next', kind: 'tap' },
        { title: 'Shop', kind: 'url', url: 'https://shop.example/a' },
      ],
    });
  });

  it('has no content for a hello without buttons, a question or a file', () => {
    expect(contentOf(inputOf({ version_number: 2 }))).toBeNull();
    expect(contentOf(inputOf({ message_type: 'email_question' }))).toBeNull();
    expect(
      contentOf(inputOf({ message_type: 'message', message_number: 1, version_number: 3 })),
    ).toBeNull();
  });

  it('keeps the follow ask’s profile link and its tap button', () => {
    expect(contentOf(inputOf({ message_type: 'follow_request' }))).toEqual({
      version_number: 1,
      buttons: [
        { title: 'Profile', kind: 'url', url: 'https://www.instagram.com/shop.account' },
        { title: 'Done', kind: 'tap' },
      ],
    });
  });

  it('keeps a text’s link buttons of the version sent, with the default title when left empty', () => {
    expect(
      contentOf(inputOf({ message_type: 'message', message_number: 1, version_number: 1 })),
    ).toEqual({
      version_number: 1,
      buttons: [{ title: 'Go', kind: 'url', url: 'https://x.example/one' }],
    });
    const second = contentOf(
      inputOf({ message_type: 'broadcast', message_number: 1, version_number: 2 }),
    );
    expect(second?.version_number).toBe(2);
    expect(second?.buttons?.[0]).toMatchObject({ kind: 'url', url: 'https://x.example/two' });
    expect(second?.buttons?.[0]?.title).toMatch(/^t:/);
  });

  it('keeps the cards as she saw them, with the picture’s upload and the original link', () => {
    expect(
      contentOf(
        inputOf({
          message_type: 'message',
          message_number: 2,
          message_kind: 'cards',
          version_number: 1,
        }),
      ),
    ).toEqual({
      version_number: 1,
      cards: [
        { title: 'For Riya', subtitle: 'Line', image_upload_id: 'upl_k7x9m2pqr4w8n1v3a1b2c' },
        {
          title: 'Linked',
          url: 'https://x.example/card',
          buttons: [{ title: 'See', kind: 'url', url: 'https://x.example/card' }],
        },
      ],
    });
  });

  it('keeps the quick replies’ titles', () => {
    expect(
      contentOf(inputOf({ message_type: 'broadcast', message_number: 3, version_number: null })),
    ).toEqual({ version_number: null, quick_replies: [{ title: 'Yes' }, { title: 'No' }] });
  });

  it('never puts a tracked /l/ link in the content', () => {
    for (const message of [
      {},
      { message_type: 'message' as const, message_number: 1 },
      { message_type: 'message' as const, message_number: 2, message_kind: 'cards' as const },
    ]) {
      expect(JSON.stringify(contentOf(inputOf(message)))).not.toContain('/l/');
    }
  });
});
