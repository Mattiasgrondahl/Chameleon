## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## How you checked it

- [ ] `npm run typecheck` and `npm run build` pass, and `dist/` is committed (the plugin runs it directly)
- [ ] `npm test` passes
- [ ] If you changed anything under `src/analyze/` or `src/compare.ts`: `npm run bench` and `npm run bench -- --set holdout` results before and after are pasted below
- [ ] New behaviour has a test that fails without the change

## Benchmark (only for analysis changes)

```
before:
after:
```

Do not tune against the held-out set: if a held-out case drove this change, say so, so it can be moved to the development set.
