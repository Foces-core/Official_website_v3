// Guard for the ADR-0029 service-worker contract: public/sw.js must stay a
// self-destructing stub. It replaces any legacy precaching worker at the
// same URL, wipes its caches, unregisters itself, and never serves cached
// content. A real precaching SW must not be reintroduced (AGENTS.md §2.1).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function stripComments(src) {
  let out = '';
  let i = 0;
  let quote = null;
  let escaped = false;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += Math.min(2, src.length - i);
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

// Returns a list of human-readable contract violations for a sw.js source.
// Exported so the contract has regression tests (tests/unit/checkSw.spec.js).
export function evaluateSwSource(src) {
  // Strip comments but preserve string literals (URLs like https:// must not
  // be mangled), then normalize whitespace and optional chaining so
  // multi-line calls and `caches?.match(...)` are recognized exactly like
  // `caches.match(...)`.
  const code = stripComments(src);
  const normalized = code.replace(/\s+/g, ' ').replace(/\s+\./g, '.').replace(/\?\./g, '.');

  const failures = [];

  if (!/addEventListener\(\s*['"]activate['"]/.test(normalized)) {
    failures.push('missing activate listener — must clean up legacy workers on activate');
  }

  const required = [
    { token: 'caches.keys()', why: 'must enumerate legacy caches' },
    { token: 'caches.delete(', why: 'must wipe legacy caches' },
    { token: 'registration.unregister()', why: 'must unregister itself' },
  ];
  for (const { token, why } of required) {
    if (!normalized.includes(token)) {
      failures.push(`missing ${JSON.stringify(token)} — ${why}`);
    }
  }

  const forbidden = [
    { token: 'caches.open(', why: 'precaching/runtime caching is forbidden (ADR-0029)' },
    { token: 'caches.match(', why: 'must never serve cached responses' },
    { token: 'importScripts(', why: 'the stub must stay dependency-free' },
  ];
  for (const { token, why } of forbidden) {
    if (normalized.includes(token)) {
      failures.push(`forbidden ${JSON.stringify(token)} — ${why}`);
    }
  }
  // Case-insensitive: `new Workbox()` must match just like `workbox`.
  if (/workbox/i.test(normalized)) {
    failures.push('forbidden "workbox" — Workbox/precache runtime is forbidden');
  }

  return failures;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const swPath = path.join(root, 'public', 'sw.js');

  let src;
  try {
    src = fs.readFileSync(swPath, 'utf8');
  } catch (err) {
    console.error(`check:sw cannot read ${swPath}: ${err.message}`);
    process.exit(1);
  }

  const failures = evaluateSwSource(src);
  if (failures.length) {
    console.error('check:sw failed — service worker contract violated:');
    for (const line of failures) console.error(`  - ${line}`);
    process.exit(1);
  }

  console.log('✓ check:sw: sw.js is the self-destructing ADR-0029 stub.');
}

// Run as a CLI only when executed directly (not when imported by tests).
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main();
}
