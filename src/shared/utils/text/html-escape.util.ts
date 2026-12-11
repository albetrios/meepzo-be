/** Escape text for safe interpolation into HTML email bodies. */
export function escapeHtml(text: string): string {
  // nosemgrep: javascript.audit.detect-replaceall-sanitization.detect-replaceall-sanitization — complete five-character escape for HTML text and attributes; `&` goes first so nothing is double-escaped
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
