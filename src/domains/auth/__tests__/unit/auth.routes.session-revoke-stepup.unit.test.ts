import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * Regression for sec-A7 (Low): `DELETE /me/sessions` and `DELETE /me/sessions/:session_id` used
 * to require only `app.authenticate`. A holder of a stolen bearer could revoke every
 * other session of the legitimate user, kicking them out of their own browser long
 * enough to complete a transfer in another tab.
 *
 * Both routes now require `requireStrongRecentStepUpPreHandler` — a STRONG step-up
 * (the 2FA code, or the email code for a person without settled 2FA — AT15), stricter than
 * the enroll gate: a provisional-MFA window can open the enroll gate but must NOT revoke
 * sessions, and a person with settled 2FA must step up with the 2FA code.
 *
 * Tests against the source text of `auth.routes.ts` because registering the live
 * plugin in a unit test pulls in `@fastify/rate-limit`, `zod-type-provider`, and the
 * full DI surface — far beyond the scope of "does this route declare the right
 * preHandler". The relationship between source text and runtime behavior is direct:
 * the preHandler array is the only mechanism that wires the step-up check at the
 * route level, so the source-text assertion is sufficient as a regression guard.
 */
describe('auth.routes — DELETE /me/sessions requires recent step-up (sec-A7)', () => {
  const routesSource = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'auth.routes.ts'),
    'utf8',
  );

  it('DELETE /me/sessions registration includes requireStrongRecentStepUpPreHandler', () => {
    // Match the `zodApplication.delete('/me/sessions', { ... })` block (no trailing slash
    // qualifier so it does not falsely match `/me/sessions/:session_id` below) and assert it
    // mentions the step-up preHandler.
    const blockPattern =
      /zodApplication\.delete\(\s*'\/me\/sessions'\s*,\s*\{[\s\S]*?\}\s*,\s*controller\./;
    const match = blockPattern.exec(routesSource);
    expect(match).not.toBeNull();
    expect(match?.[0]).toContain('requireStrongRecentStepUpPreHandler');
  });

  it('DELETE /me/sessions/:session_id registration includes requireStrongRecentStepUpPreHandler', () => {
    const blockPattern =
      /zodApplication\.delete[^(]*\(\s*'\/me\/sessions\/:session_id'\s*,\s*\{[\s\S]*?\}\s*,\s*controller\./;
    const match = blockPattern.exec(routesSource);
    expect(match).not.toBeNull();
    expect(match?.[0]).toContain('requireStrongRecentStepUpPreHandler');
  });

  // change-sign-in TD4, K3: a borrowed session must not quietly clear the owner's trusted devices
  // either, so revoking one takes the same strong gate.
  it('DELETE /me/trusted-devices/:trusted_device_id registration includes requireStrongRecentStepUpPreHandler', () => {
    const blockPattern =
      /zodApplication\.delete[^(]*\(\s*'\/me\/trusted-devices\/:trusted_device_id'\s*,\s*\{[\s\S]*?\}\s*,\s*controller\.revokeTrustedDevice/;
    const match = blockPattern.exec(routesSource);
    expect(match).not.toBeNull();
    expect(match?.[0]).toContain('requireStrongRecentStepUpPreHandler');
  });

  // change-sign-in K3, D-B4: asking to move the sign-in address takes a strong re-sign-in; the
  // confirm (the code is the proof) and the cancel do not.
  it('POST /me/email-change registration includes requireStrongRecentStepUpPreHandler', () => {
    const blockPattern =
      /zodApplication\.post\(\s*'\/me\/email-change'\s*,\s*\{[\s\S]*?\}\s*,\s*controller\.requestEmailChange/;
    const match = blockPattern.exec(routesSource);
    expect(match).not.toBeNull();
    expect(match?.[0]).toContain('requireStrongRecentStepUpPreHandler');
  });

  it('POST /me/email-change/confirm carries no step-up preHandler', () => {
    const blockPattern =
      /zodApplication\.post\(\s*'\/me\/email-change\/confirm'\s*,\s*\{[\s\S]*?\}\s*,\s*controller\.confirmEmailChange/;
    const match = blockPattern.exec(routesSource);
    expect(match).not.toBeNull();
    expect(match?.[0]).not.toContain('StepUp');
  });

  it('DELETE /me/email-change carries no step-up preHandler', () => {
    const blockPattern =
      /zodApplication\.delete\(\s*'\/me\/email-change'\s*,\s*\{[\s\S]*?\}\s*,\s*controller\.cancelEmailChange/;
    const match = blockPattern.exec(routesSource);
    expect(match).not.toBeNull();
    expect(match?.[0]).not.toContain('StepUp');
  });
});
