import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateSwSource } from '../../scripts/maintenance/check-sw.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const shippedStub = fs.readFileSync(path.join(here, '..', '..', 'public', 'sw.js'), 'utf8');

describe('check:sw — ADR-0029 self-destructing stub contract', () => {
  it('accepts the shipped public/sw.js', () => {
    expect(evaluateSwSource(shippedStub)).toEqual([]);
  });

  it.each([
    ['a direct cache read', 'caches.match(event.request)'],
    ['an optional-chain cache read', 'caches?.match(event.request)'],
    ['a direct cache open', 'caches.open("precache")'],
    ['an optional-chain cache open', 'caches?.open("precache")'],
  ])('rejects %s', (_label, call) => {
    const mutated = `${shippedStub}\nself.addEventListener('fetch', (event) => { ${call}; });`;
    const failures = evaluateSwSource(mutated);
    expect(failures.some((f) => f.startsWith('forbidden'))).toBe(true);
  });

  it('rejects a worker without the activate cleanup listener', () => {
    const failures = evaluateSwSource(
      "self.addEventListener('install', () => self.skipWaiting());",
    );
    expect(failures.join('\n')).toMatch(/activate/);
  });

  it('rejects Workbox/precache runtime', () => {
    const failures = evaluateSwSource(`${shippedStub}\nnew Workbox();`);
    expect(failures.some((f) => f.includes('workbox'))).toBe(true);
  });

  it('does not treat // inside URL strings as a comment', () => {
    // The URL's // must not truncate the rest of the line (which holds a
    // required token) and must not create a false forbidden match.
    const src = `
      self.addEventListener('activate', (event) => {
        const docs = "https://example.com/docs";
        event.waitUntil((async () => {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
          await self.registration.unregister();
        })());
      });
    `;
    expect(evaluateSwSource(src)).toEqual([]);
  });

  it('still strips real // comments (forbidden token in comment only)', () => {
    const src = `
      self.addEventListener('activate', (event) => {
        event.waitUntil((async () => {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
          await self.registration.unregister();
        })()); // caches.match(request) mentioned in comment
      });
    `;
    expect(evaluateSwSource(src)).toEqual([]);
  });
});
