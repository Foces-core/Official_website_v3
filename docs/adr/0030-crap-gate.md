# 0030. Require fresh coverage for the deterministic CRAP gate

**Status:** Accepted

## Context

The CRAP gate combines ESLint's cyclomatic-complexity ceiling with Vitest line
coverage. Passing without a coverage summary made local runs silently skip half
of the check. This is a repository-level bound using the configured complexity
ceiling and total line coverage; it does not claim per-function coverage.

## Decision

Make missing or invalid coverage a hard failure. `pnpm check` generates coverage
and runs the gate immediately after unit tests; CI keeps the same order.

## Consequences

Local and CI checks use fresh coverage. Running `pnpm crap:gate` alone requires
`pnpm test:unit --coverage` first. `pnpm check` runs both commands in order.
