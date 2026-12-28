# Release

Checklist for publishing ak-gemini to npm. Do every step in order. A step is
done when its command exits 0 or its check holds.

## Before you start

- New source files go under `src/`. `package.json` `files` ships the whole
  `src/` folder, so a new file there needs no whitelist edit. A new file
  anywhere else does not ship unless you add it to `files`. Missing entries
  cause `ERR_MODULE_NOT_FOUND` for consumers.
- `files` must never include `plans/`, `scratch/`, `tests/`, `docs/maintainer/`
  or `.claude/`.
- An option, default, model or export change must already be reflected in
  `types.d.ts` and `docs/consumer/`.

## Checklist

1. **Typecheck and lint.** `npm run typecheck` (runs `tsc --noEmit`, then
   `oxlint`). Fix the cause of every finding.
2. **Build.** `npm run build:cjs`. Commit the regenerated `index.cjs`.
3. **Offline tests.** `npm run test:offline` runs the offline suites
   ([testing.md](testing.md#offline-tier-free)). All pass.
4. **Pack check.** Prove a consumer can install and load the tarball:
   ```bash
   rm -rf /tmp/akg-pack /tmp/akg-consumer && mkdir -p /tmp/akg-pack /tmp/akg-consumer
   npm pack --pack-destination /tmp/akg-pack
   cd /tmp/akg-consumer && npm init -y >/dev/null && npm i /tmp/akg-pack/ak-gemini-*.tgz typescript
   node -e "const m=require('ak-gemini');const k=['Transformer','Chat','Message','ToolAgent','CodeAgent','RagAgent','Embedding','ImageGenerator','FileAgent'];console.log(k.filter(x=>typeof m[x]==='function').length, typeof m.computeCost==='function')"
   node --input-type=module -e "import AI, { Transformer, computeCost } from 'ak-gemini'; console.log(Object.keys(AI).length, typeof Transformer, typeof computeCost)"
   ```
   Expect `9 true` and `9 function function`. Then write a small `.ts`
   consumer that imports a class and a type (for example
   `import { Message, type UsageData } from 'ak-gemini'`) and run
   `npx tsc --noEmit --module nodenext --moduleResolution nodenext check.ts`.
   It must exit 0.
5. **Tarball contents.** `npm pack --dry-run`. Check that `src/`,
   `index.js`, `index.cjs`, `types.d.ts`, `docs/consumer/` and `docs/history/` are listed, and
   that `plans/`, `scratch/`, `tests/`, `docs/maintainer/` and `.claude/` are
   not.
6. **Live suite, once.** `npm test` with the Vertex env from
   [testing.md](testing.md#environment). Record pass, fail and skip counts in
   the CHANGELOG entry. Investigate every failure; a 429, 503 or 529
   flake gets one re-run of that file.
7. **Pricing.** If any model was added or a rate may have moved, run the audit
   in [pricing.md](pricing.md#auditing-the-table).
8. **CHANGELOG.** Add the version entry: what changed, each bug fixed (with
   the scenario a caller would hit), measured facts with dates.
9. **Version bump.** Set the version in `package.json` (`npm version patch`
   bumps and tags; `npm run release` bumps patch AND publishes, so do not run
   it when the version is already bumped). Update any version string in
   `docs/consumer/`.
10. **Publish.** `npm publish`. `prepublishOnly` re-runs typecheck and build.
11. **MEMORY.md: no entry for the release.** Git tags and the CHANGELOG hold the release history. Add an
    entry only for a decision and its reason, or a lesson git does not show.
