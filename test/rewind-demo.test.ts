// "Yesterday's inventory design. Today's working search." The whole path, and the ways it must fail.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import { capturePage, closeSharedBrowser } from "../src/capture.js";
import type { CheckOutcome } from "../src/checks/run.js";
import { EXAMPLE, inventory, lab, problems, type Lab } from "./rewind-helpers.js";

const PATCH = "  #inventory { background-color: #123E44; border-radius: 20px }\n  #shop { border-color";

describe("the inventory", { concurrency: false }, () => {
  let l: Lab;
  let ids: string[];
  let preview: CheckOutcome;
  let source: string;
  let files: string;
  const edited = async (name: string, change: (s: string) => string) => {
    const text = change(source);
    assert.notEqual(text, source, "the edit changed something");
    await l.write(name, text);
    return l.run({ op: "verify", plan: preview.details.plan, url: name });
  };
  before(async () => {
    l = await lab();
    ids = await inventory(l);
    source = await l.read("index.html");
    files = await l.manifest();
    preview = await l.run({ op: "preview", from: ids[0], fields: ["background", "corners"] });
  });
  after(closeSharedBrowser);

  test("three looks are there in a new process, with state, time and name", async () => {
    const root = join(import.meta.dirname, "..");
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", pathToFileURL(join(root, "node_modules/tsx/dist/esm/index.mjs")).href, join(root, "src/cli.ts"), "rewind", "history", "component.json"], { cwd: l.app, env: { ...process.env, DESIGN_INSPECTOR_REWIND_DIR: l.store } });
    for (const [i, name] of ["Lagoon", "Ember", "Slate"].entries()) assert.match(stdout, new RegExp(`${ids[i]}  \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d  ${name}`));
    const r = await l.run({ op: "history" });
    assert.deepEqual((r.details.looks as { state: string }[]).map((x) => x.state), ["inventory-open", "inventory-open", "inventory-open"]);
  });

  test("the preview brings back the background and the corners, and nothing else", () => {
    assert.equal(preview.verdict, "pass", JSON.stringify(preview.problems));
    assert.equal(preview.details.status, "preview-passed");
    assert.deepEqual((preview.details.selection as { field: string; fromCurrent: unknown; toHistorical: unknown }[]).map((s) => [s.field, s.fromCurrent, s.toHistorical]), [
      ["background-color", "#262b36", "#123e44"],
      ...["top-left", "top-right", "bottom-right", "bottom-left"].map((c) => [`border-${c}-radius`, 4, 20]),
    ]);
    assert.equal((preview.details.stays as Record<string, unknown>)["border-top-color"], "#6ea8ff");
    assert.match(preview.headline, /has not been changed/);
  });

  test("search, keyboard, HUD and shop were each checked at both widths", async () => {
    const all = JSON.parse(await readFile(join(l.ctx.outDir, "check-rewind.json"), "utf8")) as { checks?: { id: string }[] };
    const plan = JSON.parse(await readFile(join(l.ctx.outDir, "rewind-plan.json"), "utf8")) as Record<string, never>;
    assert.ok(all.checks);
    assert.deepEqual(plan.preserve, { checks: ["search", "keyboard"], keep: ["#hud", "#shop"], widthsCssPx: [1280, 800], state: "inventory-open", locks: [] });
    assert.equal(plan.status, "preview-only");
    assert.equal(preview.passed, 2 * (1 + 5 + 4 + 2 + 2));
  });

  test("recording, previewing and checking left the project as it was", async () => {
    assert.equal(await l.manifest(), files);
    await assert.rejects(access(join(l.app, ".git")));
    await assert.rejects(access(join(l.app, "design-baselines")));
  });

  test("the plan is current, and names the shared class", async () => {
    const r = await l.run({ op: "plan", plan: preview.details.plan });
    assert.equal(r.verdict, "pass");
    assert.match((r.details.handOff as string[]).join("\n"), /The class panel is also on section#shop\.panel/);
  });

  test("before the edit, verification says it was not made", async () => {
    const r = await l.run({ op: "verify", plan: preview.details.plan });
    assert.equal(r.verdict, "fail");
    assert.match(r.problems[0].detail, /background-color is #262b36, not #123e44: the edit has not been made/);
  });

  test("a small edit in a separate copy is verified in a fresh page", async () => {
    const r = await edited("edited.html", (s) => s.replace("  #shop { border-color", PATCH));
    assert.equal(r.details.status, "verified-after-edit", JSON.stringify(r.problems));
    assert.match(r.headline, /Verified after the edit/);
    assert.equal(r.passed, preview.passed);
  });

  test("negative control: the old markup with the old look has lost the search", async () => {
    const old = await readFile(join(EXAMPLE, "versions", "1-lagoon.html"), "utf8");
    const r = await edited("old.html", () => old);
    assert.equal(r.verdict, "fail");
    assert.ok(problems(r).includes("works-search@1280"), problems(r).join());
  });

  test("negative control: a search field that is there and does nothing", async () => {
    const r = await edited("dead.html", (s) => s.replace("  #shop { border-color", PATCH).replace("search.addEventListener('input'", "search.addEventListener('never'"));
    assert.equal(r.verdict, "fail");
    assert.deepEqual(problems(r), ["works-search@1280", "works-search@800"], "everything else is right, only the function is gone");
    assert.match(r.problems.find((p) => p.id === "works-search@1280")?.detail ?? "", /count 1.*but 6 visible/);
  });

  test("negative control: the shared class also restyles the shop", async () => {
    const r = await edited("shared.html", (s) => s.replace("border-radius: 4px; background-color: #262B36", "border-radius: 20px; background-color: #123E44").replace("#58627a; border-radius: 4px; background-color: #1b202b", "#58627a"));
    assert.equal(r.verdict, "fail");
    assert.ok(problems(r).includes("keep-2@1280") && problems(r).includes("keep-2@800"), problems(r).join());
    assert.ok(!problems(r).some((p) => p.startsWith("works-")));
  });

  test("negative control: the border came back too, although nobody asked", async () => {
    const r = await edited("border.html", (s) => s.replace("  #shop { border-color", PATCH.replace("20px }", "20px; border-color: #7FE0C3 }")));
    assert.equal(r.verdict, "fail");
    assert.match(r.problems.find((p) => p.id === "component@1280")?.detail ?? "", /border-top-color of section#inventory\.panel went from rgb\(110, 168, 255\) to rgb\(127, 224, 195\)/);
  });

  test("negative control: right at 1280, search field cut off at 800", async () => {
    const r = await edited("narrow.html", (s) => s.replace("  #shop { border-color", PATCH).replace("</style>", "  @media (max-width: 900px) { #inventory { overflow: hidden } #search { width: 1100px } }\n</style>"));
    assert.equal(r.verdict, "fail");
    assert.ok(problems(r).length > 0 && problems(r).every((p) => p.endsWith("@800")), JSON.stringify(r.problems));
    assert.match(r.problems.map((p) => p.detail).join(" "), /cut off|input#search/);
  });

  test("the text left out, or the wrong corner, is not close enough", async () => {
    const r = await edited("one.html", (s) => s.replace("  #shop { border-color", PATCH.replace("20px }", "20px 20px 20px 18px }")));
    assert.equal(r.verdict, "fail");
    assert.ok(problems(r).includes("border-bottom-left-radius@1280"));
  });

  test("a page that changed since the preview makes the plan stale", async () => {
    await l.write("index.html", source.replace("840 gold", "99 gold"));
    const r = await l.run({ op: "plan", plan: preview.details.plan });
    await l.write("index.html", source);
    assert.equal(r.verdict, "fail");
    assert.equal(r.details.status, "stale");
    assert.equal(r.details.handOff, undefined);
  });

  test("a check cannot be dropped from the component file after the preview", async () => {
    const file = await l.read("component.json");
    await l.write("component.json", JSON.stringify({ ...JSON.parse(file), checks: [] }));
    await assert.rejects(l.run({ op: "verify", plan: preview.details.plan }), /component file changed since this preview \(checks\)/);
    await l.write("component.json", file);
  });

  test("in the timeline, A to B to C to A ends at A, by keys and by the slider", async () => {
    await l.run({ op: "history" });
    const text: (string | null)[] = [];
    await capturePage({
      url: pathToFileURL(join(l.ctx.outDir, "rewind.html")).href, width: 420, height: 900, dom: false, sessionMs: 20_000,
      session: async ({ page }) => {
        const see = async () => text.push(await page.textContent("#badge"), await page.textContent("#which"), await page.textContent("#command"));
        assert.equal(await page.textContent("#badge"), "Current");
        await page.locator("#strip button").first().click();
        await page.getByLabel("Background").check();
        await page.getByLabel("Corners").check();
        for (const k of ["ArrowRight", "ArrowRight", "Home"]) await page.keyboard.press(k);
        await see();
        await page.locator("#slider").focus();
        for (const k of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft"]) await page.keyboard.press(k);
        await see();
        assert.equal(await page.getByLabel("Text colour").isDisabled(), true, "a value that is the same cannot be brought back");
        assert.equal(await page.evaluate("document.documentElement.scrollWidth > innerWidth"), false);
      },
    });
    for (const i of [0, 3]) {
      assert.equal(text[i], "Historical image");
      assert.match(text[i + 1] ?? "", /^Lagoon/);
      assert.equal(text[i + 2], `design-inspector rewind preview component.json --from ${ids[0]} --fields background,corners`);
    }
  });

  test("an approved lock is a conflict: property and lock are named, the lock stays", async () => {
    const { visualLock } = await import("../src/checks/lock.js");
    const { approve } = await import("../src/checks/baseline.js");
    const spec = { version: 1 as const, name: "panel-look", url: "index.html", viewport: { width: 1280, height: 800 }, colorScheme: "light" as const, steps: [], masks: [], editable: [], items: [{ id: "inventory", selector: "#inventory", kind: "pixels" as const, tolerance: 1, pixelTolerance: 0.02 }] };
    // A disposable project: approving here stands in for the owner.
    await visualLock(l.ctx, spec);
    await approve(l.ctx.baseDir, l.ctx.outDir, "panel-look");
    const file = join(l.app, "design-baselines", "panel-look", "baseline.json");
    const was = await readFile(file, "utf8");
    const r = await l.run({ op: "preview", from: ids[0], fields: ["background", "corners"] });
    assert.equal(r.verdict, "fail");
    assert.deepEqual(problems(r), ["lock-panel-look"]);
    assert.match(r.problems[0].detail, /^background-color conflicts with the approved lock "panel-look"/);
    assert.equal(r.details.plan, undefined);
    assert.equal(await readFile(file, "utf8"), was);
    await assert.rejects(access(join(l.ctx.outDir, "proposals", "panel-look")), "nothing is proposed either");
  });
});

test("the versions of the example carry no outside address", async () => {
  for (const f of ["1-lagoon", "2-ember", "3-slate"]) assert.doesNotMatch(await readFile(join(EXAMPLE, "versions", `${f}.html`), "utf8"), /https?:|url\(|@import/);
});
