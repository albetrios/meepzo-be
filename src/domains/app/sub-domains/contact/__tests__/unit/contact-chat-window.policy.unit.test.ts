import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The files that may still name the 24-hour constant (feat-automation-health AWC2): the rule itself
 * and its constant, and the window-closing notice and filter — their "closing within the hour" bounds
 * are 24-hour ones, with the ad window kept out beside them (AW5).
 */
const ALLOWED = new Set([
  'src/domains/app/sub-domains/contact/contact.constants.ts',
  'src/domains/app/sub-domains/contact/contact-chat-window.util.ts',
  'src/domains/app/sub-domains/contact/contact-chat-window.repository.ts',
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.ts',
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.repository.ts',
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation.service.ts',
  'src/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.ts',
  'src/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.ts',
  'src/domains/app/sub-domains/instagram-sending/instagram-sending-repair.repository.ts',
]);

/** Every runtime `.ts` file under `directory`, skipping `__tests__/`. */
function runtimeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : runtimeFiles(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/**
 * Policy: one standard-window rule (feat-automation-health routes-final § 4, AW3) — every place that
 * asks whether her window is open calls `contact-chat-window.util.ts`; no other file adds the 24-hour
 * constant to her last DM, and the run engine's own copy is gone.
 */
describe('Policy: one chat window rule (AW3)', () => {
  const files = runtimeFiles(join(process.cwd(), 'src')).map((path) =>
    relative(process.cwd(), path),
  );

  it('names CONTACT_CHAT_WINDOW_MS only in the rule and the reviewed window-closing files', () => {
    const offenders = files.filter(
      (path) => !ALLOWED.has(path) && readFileSync(path, 'utf8').includes('CONTACT_CHAT_WINDOW_MS'),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps no second window constant', () => {
    const offenders = files.filter((path) =>
      readFileSync(path, 'utf8').includes('AUTOMATION_RUN_CHAT_WINDOW_MILLISECONDS'),
    );
    expect(offenders).toEqual([]);
  });
});
