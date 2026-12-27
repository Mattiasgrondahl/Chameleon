// A movement copied from a recording: `npm run example:video`.
//
// The footage is made here, by this code. The copy starts wrong. After that it only gets the numbers the video
// check measured in the reference, one kind at a time, and each new recording is compared again.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { FAMILIES } from "../src/video/easing.js";
import { record, recordClean } from "../test/video-fixtures.js";

const root = resolve(".design-inspector/video-example");
await rm(root, { recursive: true, force: true });
await mkdir(root, { recursive: true });
process.env.DESIGN_INSPECTOR_VIDEO_DIR ??= resolve(".design-inspector/video-example-kept");
const ctx: CheckContext = { baseDir: root, outDir: join(root, "report"), readPath: (p) => join(root, p), pageUrl: (u) => u };

interface Move { startMs: number; ms: number; px: number; curve: string }
/** A badge that slides in over a panel. The time is the clock's, as in a real recording. */
const shoot = (name: string, m: Move) =>
  record(join(root, name), 84, `
    if (i === 0) globalThis.t0 = performance.now();
    const t = performance.now() - globalThis.t0, x = Math.min(1, Math.max(0, (t - ${m.startMs}) / ${m.ms}));
    const steps = ${JSON.stringify(Array.from({ length: 101 }, (_, i) => FAMILIES.find((f) => f.id === m.curve)!.f(i / 100)))};
    const k = x * 100, a = Math.floor(k), y = steps[a] + (k - a) * ((steps[a + 1] ?? steps[a]) - steps[a]);
    g.fillStyle = "#16233a"; g.fillRect(0, 0, 480, 270);
    g.fillStyle = "#24375a"; g.fillRect(24, 40, 432, 190);
    g.fillStyle = "#ffb020"; g.fillRect(48 + ${m.px} * y, 110, 44, 44);
  `, { width: 480, height: 270, waits: [25], number: false });

const film = (name: string, m: Move) => recordClean(join(root, name), () => shoot(name, m), m.startMs - 100, m.startMs + m.ms + 60);

const video = (spec: Record<string, unknown>) => runCheck(ctx, "video", { version: 1, ...spec });
const things = [{ id: "badge", reference: { box: { x: 48, y: 110, width: 44, height: 44 } }, current: { box: { x: 48, y: 110, width: 44, height: 44 } } }];
const compare = async (file: string): Promise<CheckOutcome> => {
  const r = await video({ op: "compare", reference: { video: "reference.webm" }, current: { video: file }, things });
  const loop = r.details.loop as { trend: string; better: string[]; stop?: string };
  console.log(`  ${r.verdict.toUpperCase()}, ${loop.trend}: ${r.headline}`);
  for (const p of r.problems) console.log(`    ${p.verdict === "fail" ? "differs" : "unknown"}  ${p.detail}`);
  if (loop.better.length) console.log(`    better   ${loop.better.join(", ")}`);
  return r;
};

const truth: Move = { startMs: 900, ms: 600, px: 240, curve: "cubic-out" };
const guess: Move = { startMs: 1000, ms: 850, px: 200, curve: "linear" };
await film("reference.webm", truth);
await film("try-1.webm", guess);

console.log("1. What the reference does, measured from its pixels");
const t = await video({ op: "track", video: "reference.webm", things: [{ id: "badge", box: things[0].reference.box }] });
const m = (t.details.moves as { ms: number; curveMs: number; px: number; easing: string; orAlso?: string[] }[])[0];
console.log(`  ${t.headline}${m.orAlso ? ` Also possible: ${m.orAlso.join(", ")}.` : ""}`);
console.log(`  The curve takes ${m.curveMs} ms. Its slow end is too slow to see, so less of it is seen moving.`);
console.log(`  It was made with ${truth.px} px in ${truth.ms} ms, ${truth.curve}. The check does not know that.`);

console.log("2. A first copy, by eye");
const first = await compare("try-1.webm");
console.log("3. The copy with the measured distance and time");
await film("try-2.webm", { ...guess, ms: m.curveMs, px: m.px });
const second = await compare("try-2.webm");
console.log("4. The copy with the measured curve as well");
await film("try-3.webm", { ...guess, ms: m.curveMs, px: m.px, curve: m.easing });
const third = await compare("try-3.webm");

await writeFile(join(root, "result.json"), JSON.stringify({ measured: m, tries: [first, second, third].map((r) => ({ verdict: r.verdict, headline: r.headline, loop: r.details.loop })) }, null, 2));
const trend = (r: CheckOutcome) => (r.details.loop as { trend: string }).trend;
const ok = first.verdict === "fail" && trend(second) === "improved" && third.verdict === "pass" && trend(third) === "matched";
console.log(`\n${ok ? "The copy got better twice, and the last one fits." : "The demo did not go as it should."} Report: ${join(ctx.outDir, third.page)}`);
process.exit(ok ? 0 : 1);
