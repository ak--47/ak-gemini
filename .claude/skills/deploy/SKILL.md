---
name: deploy
description: |
  Release ak-gemini to npm: verify, changelog, version, branch, PR, merge, then hand the publish to AK, and confirm it is
  on npm. Use when AK says "deploy", "release", "publish", "push and merge"; or on /deploy.
---

# deploy

This skill is `deploy`, not `ship`. Claude Code has a built-in `/ship` that hides a repo skill of that name.

ak-gemini ships as the npm package `ak-gemini`. Merging publishes nothing, and the repo has no CI. AK publishes by hand.
[docs/maintainer/release.md](../../../docs/maintainer/release.md) has the release checklist: follow it. This skill is
the order around it.

## 1. Before the PR

- [ ] `/verify` passes. There is no CI, so this is the only gate.
- [ ] A release: the checklist in `release.md` is done, with the live suite (paid: ask AK first).
- [ ] Read `git status`. Ask AK about files you did not change.

## 2. PR and merge

Releases go through a `release/<version>` branch and a PR. A small docs or tooling change may go straight to `main`.

```bash
git checkout -b release/<version>
git push -u origin release/<version>
gh pr create --title "ak-gemini <version>: <summary>" --body-file <file>
```

No AI attribution: no Co-Authored-By trailer for an AI tool, no "Generated with" footer. Merge only when AK says so.

## 3. Publish (AK)

Tell AK to run `npm run post` (`npm publish`) from `main`. Do not run `npm run release`: it also bumps the patch version.

## 4. After it is live

- `npm view ak-gemini version` prints the new version.
- Move a finished plan to `plans/completed/`. Remove finished tasks from `TODO.md`.
- Did AK make a decision, or did you learn something git does not show? Add it to `MEMORY.md` with the reason.
