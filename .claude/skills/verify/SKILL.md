---
name: verify
description: |
  Run ak-gemini's fixed checks before a commit, PR or release: types with lint, the free offline tests with the memory
  cap, and the CJS bundle. Use when AK says "verify", "run checks", "check everything", before /deploy or /wrap, or after
  a change. Reports each check pass or fail.
---

# verify

Run every check. They do not depend on each other, so run them at the same time. On a failure, fix the cause, then run
them all again.

```bash
npm run typecheck      # tsc, then oxlint
npm run test:offline   # memory cap, then the offline suites
npm run build:cjs && git diff --stat -- index.cjs
```

A changed `index.cjs` is not a fail: commit it with the source change that made it.

## Rules

- **Never run `npm test` or `npm run test:live` here.** They call Vertex AI, cost money and take minutes. The live suite
  runs once per release ([testing.md](../../../docs/maintainer/testing.md)).
- Never add a disable comment, `any`, `@ts-ignore` or a skipped test to make a check pass. Fix the cause.
- `Cannot find module` or `command not found`: run `npm ci`, then run the checks again.
- Report each check with its result: pass, or fail with the first error lines.
