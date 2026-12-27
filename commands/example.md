---
description: Run the bundled example (a sample design and a page with deliberate mistakes) to see Design Inspector work.
argument-hint: ""
---

Use the `design-inspector` skill and the `inspect_design` tool on the example that ships with this plugin. $ARGUMENTS is not needed.

1. Run `inspect_design` with `reference` = `${CLAUDE_PLUGIN_ROOT}/examples/basic/reference.png`, `url` = `${CLAUDE_PLUGIN_ROOT}/examples/basic/current.html`, `width` 800, `height` 500, `reset: true`.
2. Show the findings as a short list and the `report.html` path.
3. Do not edit the plugin's example files. Say the mistakes are deliberate and offer to explain each finding.
