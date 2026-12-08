import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Policy (feat-instagram-inbox K2, AC-6.3, ROUTE row R13; feat-instagram-engage K2, AC-3.5, ROUTE row
 * R7; feat-instagram-insights ROUTE row R10): a message's, a note's, a comment's or a mention's text
 * — and the writer's username — never reaches a log line. Every `logger.<level>(…)` call in the team
 * inbox's, engage's and insights' runtime code — the conversation, its messages, notes, saved
 * replies, comments, mentions, Meta's insight numbers, our analytics day counts, and the webhook
 * intake that writes them — carries ids, kinds and counts only: no `text`, `preview`, `caption`,
 * `note`, `reaction` or username field.
 *
 * Test code (`__tests__/`) is out of scope.
 */
const SCANNED_FOLDERS = [
  'src/domains/app/sub-domains/instagram-conversation',
  'src/domains/app/sub-domains/saved-reply',
  'src/domains/app/sub-domains/instagram-webhook',
  'src/domains/app/sub-domains/instagram-account/instagram-comment',
  'src/domains/app/sub-domains/instagram-account/instagram-mention',
  'src/domains/app/sub-domains/instagram-account/instagram-insight',
  'src/domains/app/sub-domains/instagram-analytics',
];

/** A log field that would carry what a person wrote. */
const TEXT_FIELD =
  /(?:^|[\s{,(])(?:text|preview|last_message_preview|caption|note|reaction|messageText|username|commenter_username|mentioned_by_username|commenterUsername|mentionedByUsername)\s*(?=[:,}])/;

/** Every runtime `.ts` file under `directory`, skipping `__tests__/`. */
function runtimeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : runtimeFiles(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/** Each `logger.<level>(…)` call's argument text in `source` (parentheses matched). */
function loggerCalls(source: string): string[] {
  const calls: string[] = [];
  const start = /\blogger\.(?:trace|debug|info|warn|error|fatal)\(/g;
  for (let match = start.exec(source); match !== null; match = start.exec(source)) {
    let depth = 1;
    let index = match.index + match[0].length;
    while (index < source.length && depth > 0) {
      const character = source[index];
      if (character === '(') depth += 1;
      else if (character === ')') depth -= 1;
      index += 1;
    }
    calls.push(source.slice(match.index + match[0].length, index - 1));
  }
  return calls;
}

describe('Policy: no message, note, comment or mention text in a log line (inbox K2 AC-6.3, engage K2 AC-3.5)', () => {
  it('scans the conversation, saved-reply, comment, mention, insight, analytics and webhook intake runtime code', () => {
    const files = SCANNED_FOLDERS.flatMap((folder) => runtimeFiles(join(process.cwd(), folder)));
    expect(files.length).toBeGreaterThan(10);
  });

  it('finds no logger call carrying a text field', () => {
    const offenders = SCANNED_FOLDERS.flatMap((folder) =>
      runtimeFiles(join(process.cwd(), folder)).flatMap((path) =>
        loggerCalls(readFileSync(path, 'utf8'))
          .filter((call) => TEXT_FIELD.test(call))
          .map((call) => `${relative(process.cwd(), path)}: logger(${call.slice(0, 120)})`),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
