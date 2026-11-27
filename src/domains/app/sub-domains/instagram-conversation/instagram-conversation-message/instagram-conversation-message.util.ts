/**
 * The newest message's preview the conversation list shows (2.A.3): its text cut to `maxCharacters`
 * (whole characters), or `null` for a file or an empty text.
 */
export function conversationMessagePreview({
  text,
  maxCharacters,
}: {
  text: string | null;
  maxCharacters: number;
}): string | null {
  if (text === null || text.length === 0) return null;
  const characters = Array.from(text);
  return characters.length <= maxCharacters ? text : characters.slice(0, maxCharacters).join('');
}
