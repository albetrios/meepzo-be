import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT_MOUNTED_ROUTE_FILES } from '@tooling/openapi/route-catalog/constants.js';

export type ExtractedRoute = { method: string; path: string };

/**
 * Domain → URL prefix mapping.
 * Must match exactly what src/routes.ts registers.
 */
export const DOMAIN_PREFIXES: Record<string, string> = {
  audit: '/api/v1/audit',
  auth: '/api/v1/auth',
  user: '/api/v1/users',
  tenancy: '/api/v1/tenancy',
  billing: '/api/v1/billing',
  notify: '/api/v1/notify',
  upload: '/api/v1/uploads',
  app: '/api/v1/app',
};

const ROUTES_DIRECTORY = join(process.cwd(), 'src', 'domains');

const ROUTE_PATTERN =
  /(?:app|zodApplication)\.(get|post|patch|put|delete)\s*(?:<[^>]+>)?\s*\(\s*['"`]([^'"`]+)['"`]/g;

export function extractRoutesFromFile(filePath: string, prefix: string): ExtractedRoute[] {
  const content = readFileSync(filePath, 'utf-8');
  const routes: ExtractedRoute[] = [];
  for (const match of content.matchAll(ROUTE_PATTERN)) {
    const method = match[1];
    const rawPath = match[2];
    if (!(method && rawPath)) continue;
    const path =
      prefix + (rawPath === '/' ? '' : rawPath.startsWith('/') ? rawPath : `/${rawPath}`);
    routes.push({ method: method.toUpperCase(), path });
  }
  return routes;
}

export function findRouteFiles(directory: string): string[] {
  const routeFiles: string[] = [];
  try {
    const entries = readdirSync(directory);
    for (const entry of entries) {
      const fullPath = join(directory, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        routeFiles.push(...findRouteFiles(fullPath));
      } else if (entry.endsWith('.routes.ts')) {
        routeFiles.push(fullPath);
      }
    }
  } catch {
    // directory may not exist
  }
  return routeFiles;
}

export function collectRoutes(): ExtractedRoute[] {
  const seen = new Set<string>();
  const routes: ExtractedRoute[] = [];

  function addRoute(method: string, path: string): void {
    const key = `${method} ${path}`;
    if (seen.has(key)) return;
    seen.add(key);
    routes.push({ method, path });
  }

  addRoute('GET', '/livez');
  addRoute('GET', '/readyz');
  addRoute('GET', '/api/v1/mcp');
  addRoute('POST', '/api/v1/mcp');

  for (const [domain, prefix] of Object.entries(DOMAIN_PREFIXES)) {
    const domainDirectory = join(ROUTES_DIRECTORY, domain);
    for (const filePath of findRouteFiles(domainDirectory)) {
      // A root-mounted file (the tracked-link redirect `/l/...`, A4 TL3) registers outside the
      // domain prefix, exactly as `src/routes.ts` mounts it.
      const isRootMounted = ROOT_MOUNTED_ROUTE_FILES.has(
        relative(ROUTES_DIRECTORY, filePath).split('\\').join('/'),
      );
      for (const { method, path } of extractRoutesFromFile(filePath, isRootMounted ? '' : prefix)) {
        addRoute(method, path);
      }
    }
  }

  return routes;
}
