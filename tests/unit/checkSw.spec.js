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
});
