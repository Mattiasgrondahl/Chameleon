// The simple commands: what a clean look at a page says it did not do, commands of the help that can be
// copied into any project, and the first steps of a library on its report page.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { saveRecipe } from "../src/front/recipe.js";
import { toolsText } from "../src/front/menu.js";

const dirs: string[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

async function project(files: Record<string, string> = {}): Promise<CheckContext> {
  const dir = await mkdtemp(join(tmpdir(), "di-r15-"));
  dirs.push(dir);
  await mkdir(join(dir, "design-checks"));
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true };
}

/** Nothing is cut off and nothing runs out, but the label lies on the title. */
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px/20px sans-serif}#card{width:200px;position:relative}b{position:absolute;top:0;left:0;background:#c00;color:#fff}</style><div id="card"><h1>Title</h1><b>New</b></div>`;
const PART = JSON.stringify({ version: 1, component: "card", url: "page.html", target: "#card", viewport: { width: 800, height: 400 } });

describe("a look at a page in which nothing was found", () => {
  test("says that overlaps were not looked at, why it is no pass, and offers the part check", async () => {
    const ctx = await project({ "page.html": PAGE });
    const r = await runCheck(ctx, "auto", { url: "page.html" });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /^No mistake at the \d+ widths .*Overlaps were not looked at, and this is not a pass: not every width was measured\. For a pass, .*parts\.md/);
    assert.ok(r.headline.length <= 400, String(r.headline.length));
    assert.ok(r.skipped!.some((s) => /over or under each other.*a part file looks at these: parts\.md/.test(s)), String(r.skipped));
    assert.doesNotMatch(JSON.stringify(r.skipped), /check --part/);
    assert.deepEqual(r.next![0]!.spec, { part: "<name>" });
    // The comparison with a design stays last, with the address of the page.
    assert.equal(r.next!.at(-1)!.spec.url, "page.html");
    assert.ok(JSON.stringify(r).length <= 2_270);
  });
  test("a pass says so too and gives no reason against itself", async () => {
    const ctx = await project({ "page.html": PAGE });
    const r = await runCheck(ctx, "auto", { url: "page.html", widths: [700, 701] });
    assert.equal(r.verdict, "pass");
    assert.match(r.headline, /Overlaps were not looked at\.$/);
  });
  test("one width gives the reason in a note", async () => {
    const ctx = await project({ "page.html": PAGE });
    const r = await runCheck(ctx, "auto", { url: "page.html", width: 800 });
    assert.equal(r.verdict, "unknown");
    assert.match(r.notes[0] ?? "", /^Not a pass: one width says nothing about the others\./);
  });
  test("says which element alone was looked at, and offers the part that is described for the page", async () => {
    const ctx = await project({ "page.html": PAGE, "design-checks/card.json": PART });
    const r = await runCheck(ctx, "auto", { url: "page.html", selector: "#card", widths: [700, 701] });
    assert.match(r.tested!, /, only #card and what is in it$/);
    assert.deepEqual(r.next![0]!.spec, { part: "card" });
    await saveRecipe(ctx, { schemaVersion: 1, name: "sweep", targetKey: "card", task: "check", sweep: true, viewports: [{ width: 700, height: 800 }, { width: 701, height: 800 }] });
    assert.deepEqual((await runCheck(ctx, "auto", { recipe: "sweep" })).next![0]!.spec, { part: "card" });
  });
  test("a mistake is told as before, without the offer", async () => {
    const ctx = await project({ "page.html": '<!doctype html><div style="width:100px;overflow:hidden"><div style="width:400px">wide</div></div>' });
    const r = await runCheck(ctx, "auto", { url: "page.html" });
    assert.equal(r.verdict, "fail");
    assert.doesNotMatch(r.headline, /Overlaps|not a pass/);
    assert.ok(!r.next!.some((n) => n.spec.part), JSON.stringify(r.next));
  });
});

describe("the list of tools", () => {
  test("names no file and no part that the project may not have", () => {
    for (const parts of [[], ["hud"], ["inventory-old"]]) {
      const text = toolsText(parts);
      const commands = text.split("\n").filter((l) => /^ {2}\S/.test(l)).join("\n");
      assert.doesNotMatch(commands, /inventory/);
      for (const line of ["check --page <page> --reference <design.png>", "stress <part>", 'preview <part> --try "<selector> { max-width: 960px }"', "rewind history design-checks/<part>.json"]) assert.ok(commands.includes(line), line);
    }
  });
  test("keeps the examples of a part that is described", () => {
    const text = toolsText(["inventory"]);
    for (const line of ["stress inventory", "history inventory", "rewind history design-checks/inventory.json", "check --page <page>"]) assert.ok(text.includes(line), line);
    assert.doesNotMatch(text, /inventory\.html/);
  });
});

test("the report page of an empty library shows the three steps it announces", async () => {
  const ctx = await project();
  for (const spec of [{ op: "list" }, { op: "reuse", name: "button" }]) {
    const r = await runCheck(ctx, "library", spec);
    assert.match(r.headline, /in three steps/);
    const page = await readFile(join(ctx.outDir, r.page), "utf8");
    for (const step of ["<p>1. Name the part", "<p>2. Run: design-inspector check lock", "<p>3. Run: design-inspector library list"]) assert.ok(page.includes(step), step);
  }
});
