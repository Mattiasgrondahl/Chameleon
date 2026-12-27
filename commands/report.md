---
description: Open the newest Design Inspector report and summarise it in 3 lines.
argument-hint: "[report-folder]"
---

Find the newest `report.html` or `check-*.html` under `.design-inspector/` in the project (or under $ARGUMENTS if the user gave a folder).

- The newest is `check-auto.html` and it names `check/report.html`: it is a comparison with a design. Use `check/report.html` beside it, and call `get_findings` with that `check` folder as `outDir`.
- Any other `check-*.html`: give its path, take the numbers from `headline` and `problems` in the `.json` of the same name, and skip steps 1 and 2.

1. Open `report.html` for the user (or print its full path if you cannot open it).
2. For the numbers, call `get_findings` with `limit: 5` (`outDir` only for a subfolder of `.design-inspector`; it refuses any other folder). For a report elsewhere, read only the fields before `regions` in its `report.json`, then the first few entries of `findings`. Never read `report.json` whole: it can be very large.
3. Summarise in exactly 3 lines: the verdict and loop status, the top remaining problems, and what to do next. The pixel match is only a rough indicator; mention it last, if at all.
4. Do not run a new inspection and do not edit code.
