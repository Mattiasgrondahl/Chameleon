# Contributing

Thanks for helping. Small, focused pull requests are easiest to review.

## Setup

```bash
npm ci
npx playwright@1.66.0 install chromium --no-shell   # same version as package.json; or use an installed Chrome or Edge
npm test           # needs Node 20.12+; the tool itself runs on 20.10
npm run build      # dist/ is committed: the plugin runs it directly
```

## Where help is most useful

- **Reproducible examples.** A small HTML page plus a reference image where the tool names the wrong problem is the most valuable contribution. Use the "Wrong or missing finding" issue template.
- **Benchmark cases.** New cases go into the development set first. Only original pages or permissively licensed templates (MIT, Apache-2.0, CC0, CC BY with attribution); no screenshots of real sites, no GPL/AGPL code, no CC BY-SA or NC material.
- **Platform reports.** Results on Linux and macOS, and with real Figma exports, are not verified yet.

## Guidelines

- Open an issue first for anything larger than a bug fix, so we agree on scope.
- Add or update tests for behaviour you change. Unit tests use synthetic images, so they run without a browser.
- Run `npm run typecheck` and `npm test` before opening a pull request. For changes to the analysis (`src/analyze/`, `src/compare.ts`), paste `npm run bench` and `npm run bench -- --set holdout` before and after (the pull request template asks for it). Never tune against the held-out set; a held-out case that drove a change moves to the development set.
- Security-relevant changes (paths, URLs, the browser) must keep the MCP policy in [SECURITY.md](SECURITY.md) and its tests passing.
- Keep the comparison engine independent of any AI provider. AI-assisted analysis must be optional.
- Label every finding honestly: `measured` for computed values, `estimated` for inferences.
- Do not commit private screenshots, source code or credentials.

## Reporting bugs

Use the bug report template, or "Wrong or missing finding" when the tool's diagnosis is wrong. Include your OS, Node version, the command you ran and, if you can share it, the reference and current images. Security problems: see [SECURITY.md](SECURITY.md), not a public issue.

## Conduct

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
