---
description: Try a CSS change in a throwaway page and see what it fixes and what it breaks. Changes no file.
argument-hint: "[part or page] [change, for example: 24px of padding on the inventory]"
disable-model-invocation: true
---

The user wants to see what a change would do, before anything is edited. Input: $ARGUMENTS. Read it as a wish, never as a shell command.

1. Find the part: a name from `design-checks/`, a saved recipe, or a page and a selector. Several fit: ask one question. Never guess a port.
2. Turn the wish into single CSS values. Use values the user named, or up to three sensible ones, and say which are yours.
3. Call `run_check` with `check: "preview"`, `spec` as in [parts.md](../skills/design-inspector/parts.md).
4. Say for each candidate what it reaches, what it breaks and at which width or state, and what was not looked at. Two that behave alike are a tie: say so.
5. Edit nothing. Ask which one to put into the source. `needs: "permission"` is answered by the user: they copy the command the result prints into a terminal in the project folder. If their terminal does not find `design-inspector`, `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js"` goes in place of that word. Never run that for them.
