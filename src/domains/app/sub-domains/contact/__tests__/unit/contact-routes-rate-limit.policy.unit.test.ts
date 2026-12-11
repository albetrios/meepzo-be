import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The contact routes' expensive starts — the bulk erase (feat-audience RC-6) and the contact export
 * start (RC-7) — both take an API key, so they spread the expensive budget keyed per organization +
 * actor (`EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT`), never the user-or-IP preset
 * (`EXPENSIVE_AUTHED_RATE_LIMIT`), which would put every API-key caller behind one egress IP in one
 * shared bucket — the cross-tenant exhaustion audit #14 fixed.
 *
 * Anchored per route, as the organization routes' policy, so a silent regression on either fails.
 */
describe('contact routes rate-limit policy (audit #14)', () => {
  function findRouteBlock({
    routesFile,
    httpMethod,
    urlLiteral,
  }: {
    routesFile: string;
    httpMethod: string;
    urlLiteral: string;
  }): string {
    const source = readFileSync(join(process.cwd(), routesFile), 'utf8');
    const escapedUrl = urlLiteral.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Allow optional generic args (e.g. zodApplication.get<{ Params: ... }>(...))
    const pattern = new RegExp(
      `zodApplication\\.${httpMethod}(?:<[^>]*>)?\\(\\s*'${escapedUrl}',\\s*\\{([\\s\\S]*?)\\n\\s{4,6}\\},\\n\\s{4,6}\\w`,
      'm',
    );
    const match = source.match(pattern);
    if (!match) {
      throw new Error(`route block not found: ${httpMethod.toUpperCase()} ${urlLiteral}`);
    }
    return match[1] ?? '';
  }

  it('POST /contacts/bulk-deletions has EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT (up to 100,000 erasures)', () => {
    const block = findRouteBlock({
      routesFile: 'src/domains/app/sub-domains/contact/contact.routes.ts',
      httpMethod: 'post',
      urlLiteral: '/contacts/bulk-deletions',
    });

    expect(block).toContain('...EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config');
    expect(block).not.toContain('...EXPENSIVE_AUTHED_RATE_LIMIT');
  });

  it('POST /contact-exports has EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT (up to 100,000 rows)', () => {
    const block = findRouteBlock({
      routesFile: 'src/domains/app/sub-domains/contact/contact-export/contact-export.routes.ts',
      httpMethod: 'post',
      urlLiteral: '/contact-exports',
    });

    expect(block).toContain('...EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config');
    expect(block).not.toContain('...EXPENSIVE_AUTHED_RATE_LIMIT');
  });
});
