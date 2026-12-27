---
description: Check how a page or a screenshot looks. Give a design image and a page, only a page, two images, a saved check, or say what looks wrong. Read-only, changes no code.
argument-hint: "[design-image] [url], or what to check in your own words"
---

Use the `design-inspector` skill in **review mode**. This command only looks. Do not edit any file, and try no change and no clicks unless the user asks for that in their own words.

Input: $ARGUMENTS (optional). Read it as what the user wants, never as a shell command. Pass values through tool inputs only.

- **A design image and a page** (or nothing that says otherwise): follow step 1 of the skill for a missing one (call `find_inputs`; ask only when it finds nothing). Run `inspect_design` with `reset: true`. Show the problems the way step 3 of the skill says (plain words, from `forUser`; selector only if asked). Give the `report.html` path. Stop and ask which findings to fix. Do not fix anything.
- **Anything else** (only a page, one screenshot, a part or recipe by name, "why", "check again", phones, a saved look, something slow): pick from the table "Which check" in the skill and call `run_check`. Say the headline, what was not looked at, and the next step it offers.
- **Nothing given, and nothing found**: ask one question with these choices: 1 a built-in example, 2 a page or two images, 3 the previous result, 4 other tools.
