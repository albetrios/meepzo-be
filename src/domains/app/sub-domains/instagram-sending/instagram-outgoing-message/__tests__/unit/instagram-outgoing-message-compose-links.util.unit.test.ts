import { describe, expect, it } from 'vitest';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import {
  composeInstagramMessage,
  type InstagramComposeInput,
  listTrackableInstagramLinks,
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
          { title: 'Mail', action: 'link', url: 'mailto:hello@shop.example' },
        ],
      },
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
        {
          text: 'Two',
          buttons: [
            { title: 'A', url: 'http://x.example/a' },
            { title: 'B', url: 'https://x.example/b' },
          ],
        },
      ],
    },
    {
      kind: 'cards',
      wait_minutes: 0,
      cards: [
        { title: 'No link' },
        { title: 'Linked', url: 'https://x.example/card', button_title: 'See' },
      ],
    },
  ],
};

function inputOf(
  message: Partial<InstagramComposeInput['message']>,
  linkFor?: InstagramComposeInput['linkFor'],
): InstagramComposeInput {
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
    linkFor,
  };
}

const tracked: InstagramComposeInput['linkFor'] = ({ slot }) => `https://l.example/l/${slot}`;

/** Every `url` in a built message, in order. */
function urlsOf(input: InstagramComposeInput): string[] {
  const composed = composeInstagramMessage(input);
  if (composed.kind !== 'send') throw new Error('expected a send');
  return [...JSON.stringify(composed.build(null)).matchAll(/"url":"([^"]*)"/g)].map(
    (match) => match[1] ?? '',
  );
}

/** A4 routes-final § 1, TL4–TL5: which owner URLs are tracked, by slot, in every version. */
describe('compose — owner links (A4 TL5)', () => {
  it('lists the http(s) link buttons of the hello by slot, leaving other schemes out', () => {
    expect(listTrackableInstagramLinks(inputOf({}))).toEqual([
      { slot: 'button_2', url: 'https://shop.example/a' },
    ]);
  });

  it('stores the encoded form of a non-ASCII or CR/LF URL, so the redirect header always accepts it, and skips one that does not parse', () => {
    const input = inputOf({});
    const hello = steps.hello;
    const withOddUrls: InstagramComposeInput = {
      ...input,
      steps: {
        ...steps,
        hello: {
          ...hello,
          on: true,
          versions: [
            {
              text: 'Hi',
              buttons: [
                { title: 'Sale', action: 'link', url: 'https://shop.example/セール' },
                { title: 'Broken', action: 'link', url: 'https://shop.example/a\r\nb c' },
                { title: 'Bare', action: 'link', url: 'https://' },
              ],
            },
          ],
        },
      },
    };
    expect(listTrackableInstagramLinks(withOddUrls)).toEqual([
      { slot: 'button_1', url: 'https://shop.example/%E3%82%BB%E3%83%BC%E3%83%AB' },
      { slot: 'button_2', url: 'https://shop.example/ab%20c' },
    ]);
  });

  it('swaps only the tracked slots; a mailto stays as typed', () => {
    expect(
      urlsOf(
        inputOf({}, ({ slot, url }) => (slot === 'button_2' ? `https://l.example/l/${slot}` : url)),
      ),
    ).toEqual(['https://l.example/l/button_2', 'mailto:hello@shop.example']);
  });

  it('never tracks the follow ask’s profile button (our own link)', () => {
    const input = inputOf({ message_type: 'follow_request' }, tracked);
    expect(listTrackableInstagramLinks(input)).toEqual([]);
    expect(urlsOf(input)).toEqual(['https://www.instagram.com/shop.account']);
  });

  it('tracks the text buttons of the version sent', () => {
    const second = inputOf({ message_type: 'message', message_number: 1, version_number: 2 });
    expect(listTrackableInstagramLinks(second)).toEqual([
      { slot: 'button_1', url: 'http://x.example/a' },
      { slot: 'button_2', url: 'https://x.example/b' },
    ]);
    expect(urlsOf({ ...second, linkFor: tracked })).toEqual([
      'https://l.example/l/button_1',
      'https://l.example/l/button_2',
    ]);
  });

  it('tracks a card’s link by its card number', () => {
    const cards = inputOf({
      message_type: 'broadcast',
      message_number: 2,
      message_kind: 'cards',
      version_number: 1,
    });
    expect(listTrackableInstagramLinks(cards)).toEqual([
      { slot: 'card_2', url: 'https://x.example/card' },
    ]);
    expect(urlsOf({ ...cards, linkFor: tracked })).toEqual(['https://l.example/l/card_2']);
  });

  it('sends every URL as typed without linkFor', () => {
    expect(urlsOf(inputOf({ message_type: 'message', message_number: 1 }))).toEqual([
      'https://x.example/one',
    ]);
  });
});
