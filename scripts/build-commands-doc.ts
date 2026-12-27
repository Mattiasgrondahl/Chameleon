// Fills the two tables in docs/COMMANDS.md from the program's own lists: npm run docs:commands.
// A test compares the file with these lists, so it cannot say something the program does not do.
import { readFile, writeFile } from "node:fs/promises";
import { CAPABILITIES } from "../src/front/capabilities.js";
import { SCENARIOS } from "../src/front/play.js";
import { COMMAND, FLAGS, flagsOf, FRONT_KINDS } from "../src/front/specs.js";

const cell = (s: string): string => s.replace(/\|/g, "\\|");
const DOES = { look: "looks", try: "tries CSS in a throwaway page", play: "clicks and swaps content in a throwaway page, after your yes" };

export const tables: Record<string, () => string> = {
  capabilities: () => ["| Ask | What it answers | Command | Needs | Limit |", "|---|---|---|---|---|", ...CAPABILITIES.map((c) => `| "${cell(c.say)}" | **${c.name}.** ${cell(c.what)} | \`${cell(c.example)}\` | ${cell(c.needs)}; ${c.id === "playground" ? DOES.play.replace(", after your yes", "") : DOES[c.mode]}${c.offline ? "; no browser needed" : ""} | ${cell(c.limit)} |`)].join("\n"),
  options: () => {
    const seen = new Set<string>();
    return ["| Option | For | Meaning |", "|---|---|---|", ...FLAGS.filter((f) => !seen.has(f.flag) && seen.add(f.flag)).map((f) => `| \`--${f.flag}${f.value ? ` ${cell(f.value)}` : ""}\` | ${FRONT_KINDS.filter((k) => flagsOf(k).some((x) => x.flag === f.flag)).map((k) => COMMAND[k].name).join(", ")} | ${cell(f.help)} |`)].join("\n");
  },
  scenarios: () => ["| Name | What is changed in the throwaway page |", "|---|---|", ...Object.entries(SCENARIOS).map(([k, v]) => `| \`${k}\` | ${v} |`)].join("\n"),
};

export function fill(text: string): string {
  return Object.entries(tables).reduce((t, [name, make]) => t.replace(new RegExp(`(<!-- ${name}:start -->\\n)[\\s\\S]*?(<!-- ${name}:end -->)`), (_, a: string, b: string) => `${a}${make()}\n${b}`), text);
}

if (process.argv[1]?.endsWith("build-commands-doc.ts")) {
  const file = "docs/COMMANDS.md";
  await writeFile(file, fill((await readFile(file, "utf8")).replace(/\r\n/g, "\n")));
  console.log(`Updated ${file}.`);
}
