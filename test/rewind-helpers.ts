// A disposable project and a disposable history for the Rewind tests. Nothing here touches the user's own.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";

export const EXAMPLE = join(import.meta.dirname, "..", "examples", "rewind");

export interface Lab {
  dir: string;
  app: string;
  store: string;
  ctx: CheckContext;
  run: (spec: Record<string, unknown>) => Promise<CheckOutcome>;
  write: (name: string, text: string) => Promise<void>;
  read: (name: string) => Promise<string>;
  /** Digest of every file in the project except the report folder. */
  manifest: () => Promise<string>;
}

const made: string[] = [];
// At the very end: a server that a test started may still have its folder open before that.
process.on("exit", () => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 4 }); });

export async function lab(): Promise<Lab> {
  const dir = await mkdtemp(join(tmpdir(), "di-rewind-"));
  made.push(dir);
  const app = join(dir, "app");
  await mkdir(app);
  // One history for all labs of a test file: they may run at the same time, and each project has its own folder in it.
  // Made without a pause, or labs that start together would each choose one and replace the other's.
  if (!process.env.DESIGN_INSPECTOR_REWIND_DIR) made.push((process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-history-"))));
  const store = process.env.DESIGN_INSPECTOR_REWIND_DIR;
  const ctx: CheckContext = { baseDir: app, outDir: join(app, ".design-inspector"), readPath: (p) => join(app, p), pageUrl: (u) => u };
  return {
    dir, app, store, ctx,
    run: (spec) => runCheck(ctx, "rewind", { version: 1, file: "component.json", ...spec }),
    write: (name, text) => writeFile(join(app, name), text),
    read: (name) => readFile(join(app, name), "utf8"),
    manifest: async () => {
      const files = (await readdir(app, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.includes(".design-inspector")).map((f) => join(f.parentPath, f.name)).sort();
      return (await Promise.all(files.map(async (f) => `${f} ${createHash("sha256").update(await readFile(f)).digest("hex")}`))).join("\n");
    },
  };
}

/** The inventory with its three looks recorded. Returns their ids, oldest first. */
export async function inventory(l: Lab): Promise<string[]> {
  await copyFile(join(EXAMPLE, "component.json"), join(l.app, "component.json"));
  const ids: string[] = [];
  for (const [file, label] of [["1-lagoon", "Lagoon"], ["2-ember", "Ember"], ["3-slate", "Slate"]]) {
    await copyFile(join(EXAMPLE, "versions", `${file}.html`), join(l.app, "index.html"));
    ids.push((await l.run({ op: "record", label })).details.id as string);
  }
  return ids;
}

export const problems = (r: CheckOutcome): string[] => r.problems.map((p) => p.id);

/** A small page with one card, for one question at a time. */
export const card = (css: string, body: string, script = ""): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#ffffff;font:16px sans-serif;color:#111111}#card{position:absolute;left:40px;top:40px;width:300px;height:200px;padding:20px;background:#ddeeff;border:2px solid #333333;border-radius:4px}${css}</style><body><div id="card">${body}</div>${script ? `<script>${script}</script>` : ""}</body></html>`;

export const cardFile = (more: Record<string, unknown> = {}): string =>
  JSON.stringify({ version: 1, component: "card", url: "index.html", target: "#card", viewport: { width: 600, height: 400 }, checks: [{ id: "press", steps: [{ op: "click", target: "#go" }, { op: "expect", target: "#said", is: "text", value: "done" }] }], ...more });

export const BODY = '<p>Hello</p><button id="go" type="button">Go</button> <span id="said">wait</span>';
export const PRESS = "document.getElementById('go').onclick=()=>{document.getElementById('said').textContent='done'}";

/** Record `then`, change the page to `now`, preview. */
export async function trial(o: { then: string; now?: string; file?: Record<string, unknown>; fields?: string[]; more?: Record<string, unknown> }): Promise<{ l: Lab; id: string; r: CheckOutcome }> {
  const l = await lab();
  await l.write("component.json", cardFile(o.file));
  await l.write("index.html", o.then);
  const id = (await l.run({ op: "record", label: "then" })).details.id as string;
  if (o.now) await l.write("index.html", o.now);
  return { l, id, r: await l.run({ op: "preview", from: id, fields: o.fields ?? ["background"], ...o.more }) };
}
export const why = (r: { problems: { id: string; detail: string }[] }, id: string): string => r.problems.find((p) => p.id.startsWith(id))?.detail ?? `nothing about ${id}`;
