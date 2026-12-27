# Demo scenarios

Three small projects with an original design image (`designs/home.png`, rendered from `design.html`) and a page (`index.html`) with planted mistakes. Each fits a 30 to 60 second screen recording. Nothing here is staged: record the real output, and if it differs from what is written below, show what you got.

To run one:

```bash
cd examples/demos/1-spacing-and-colour
npm run dev            # serves index.html on the port in package.json (uses npx serve)
```

Then, in Claude Code opened in that folder: *"make this page match the design"* (or `/design-inspector:check`, then `/design-inspector:fix`).

## 1. Spacing and colour (port 5301)

**Planted:** card padding 24px → 12px, button blue → red, on both cards.

**What the tool reported** (MCP run, 2026-12-16): padding off on both cards (design ≈ 24px, page 12px), card height off, button background different (design ≈ #2563eb, page #dc2626). After restoring the CSS: "No differences found", status `target-reached`.

**Video beats:** the two pages side by side → Claude names the inputs it found → the plain list → you say yes → the fix → round 2 says done.

## 2. Missing text (port 5302)

**Planted:** the first card's description paragraph is removed; avatars shrink 48px → 32px.

**What the tool reported:** the first card is shorter than the design (design ≈ 238px, page 222px) and its button sits higher; the avatars were reported as "not found near their place" rather than as smaller. The missing paragraph was **not** named directly. This is a known weakness (see [docs/V0.3-PLAN.md](../../docs/V0.3-PLAN.md)); a fair video shows Claude reading the report image and finding the paragraph, or uses this scenario to show the limits honestly.

## 3. Several at once (port 5303)

**Planted:** cards left-aligned instead of centred, gap 24px → 8px, card headings 22px → 16px.

**What the tool reported:** heading font size different on both cards (design ≈ 22px, page 16px) and one gap finding on the row (design ≈ 24px, page 8px). The alignment change itself was not reported separately; fixing the gap and centring together cleared it. After restoring the CSS: `target-reached`.

## Rules for recordings

- Show real, unedited output. Do not cut away a wrong or missing finding to make the tool look better.
- Say on screen that values marked ≈ are read off the image.
- Do not suggest the project is made or endorsed by Anthropic.
