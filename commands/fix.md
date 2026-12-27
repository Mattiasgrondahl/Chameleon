---
description: Make a page match a design image. Inspects, shows what it would fix, and after your yes fixes and re-checks.
argument-hint: "[design-image] [url]"
---

Use the `design-inspector` skill and the `inspect_design` tool. The user wants the page fixed, but has not yet seen what will change: follow the skill's "Approval before any edit" rule.

Input: $ARGUMENTS (optional: a design image path, then a page URL or local HTML file). If one is missing, follow step 1 of the skill (call `find_inputs`; ask only when it finds nothing; never start a dev server without a yes).

1. Run `inspect_design` with `reset: true`.
2. Show the problems in plain words (skill step 3), then the plan: the numbered problems you will fix and the files you expect to change. Ask once: "Fix these? yes / pick numbers / no". Edit nothing before the answer.
3. After a yes, fix only the approved problems in the named files, following the skill's fix rules (change the cause, not the symptom; never touch the user's other uncommitted changes). Ask again before going outside that scope.
4. Run `inspect_design` again without `reset`. Follow `progress`: stop when `shouldContinue` is false.
5. End with the skill's fixed final summary (step 6: Result, Fixed, Left alone, Needs you, Check yourself, Undo).
