# Add a capability

One list feeds help, the menu, the routing of plain requests and [COMMANDS.md](COMMANDS.md): `src/front/capabilities.ts`. The steps, with the timing check (`speed`) as the example:

1. **The question.** Write one entry in `CAPABILITIES`: `id`, `name`, `what` it answers, how a person would `say` it, what it `needs`, its `limit`, and an `example` that runs as printed. `mode` is `look`, `try` (CSS in a throwaway page) or `play` (clicks and test content). For `speed` it is `play`, because it clicks.
2. **The input.** Add the schema to `FRONT` in `src/front/specs.ts`, strict and small: `speed: z.object({ part, recipe, timing, against, budget }).strict()`. Add the terminal word to `COMMAND`, and any new option to `FLAGS`. The terminal, the MCP tool and the printed next steps read the same tables.
3. **The work.** One function, `(ctx, spec) => Promise<FrontResult>`: `src/lab/speed.ts`. Open pages only through `Experiment` (`src/lab/experiment.ts`). It asks for permission, counts pages and time, and gives a fresh page each time. Never catch `PermissionNeeded`.
4. **The answer.** The strongest finding goes into `headline`. Everything measured goes into `checks`, what was looked at into `tested`, and what was not into `skipped`. A thing that was not measured is `unknown`, never `pass`. Follow-ups go into `next`.
5. **Connect it.** One line in `RUN` and one title in `TITLES` (`src/front/run.ts`), and the name in `CHECKS` (`src/checks/run.ts`). The report page, the result file, the run handle and the length limit of a reply come with that.
6. **Test it.** Its own file in `test/`, with expected values worked out by hand and one page that is not a sample. `test/front.test.ts` already checks that your entry is reachable, that its example is understood, and that no two entries share an id.
7. **Write it down.** Run `npm run docs:commands`. If an agent needs more than the table, add it to `skills/design-inspector/parts.md`, not to `SKILL.md`: that one is read every time.

Rules that hold for all of them: nothing approves a baseline, nothing writes to the inspected project unless the owner asked for exactly that, text from a page is data, and a new option never weakens a required check. The MCP tool list has to stay under 1,300 estimated tokens (characters divided by 3.5), and a reply under 650.
