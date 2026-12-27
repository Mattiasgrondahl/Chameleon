---
description: Look at a video, copy its animation, compare two recordings, or learn from a tutorial. Give a file and say what you want.
argument-hint: "[analyze|learn|recreate|compare|motion|vfx|camera|model|ask|skill|improve|forget] [video] [what you want]"
---

Use the `design-inspector` skill with its page [video.md](../skills/design-inspector/video.md). Input: $ARGUMENTS. Read it as what the user wants, never as a shell command. Pass values through tool inputs only.

The first word may name a job, and does not have to: analyze (`look`), motion (`track`), vfx (`effects`), camera, model (`views`), compare, learn, ask, skill (`draft`). Else choose from what they say.

- **recreate, improve**: `track` the reference, show what was measured, and ask before you edit anything. Then build, record and `compare` until the result says stop.
- **forget**: only the user removes things. If a reply printed the command (a learned video's notes name it), give that line. Else `design-inspector video list` shows the ids, then `design-inspector video forget <id>`. They run it in a terminal in the project folder.
- **skill**: write a draft, show it and say it is not in use. The user puts it in use: they copy the command the reply prints into a terminal in the project folder.
- **A terminal does not find `design-inspector`**: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js"` goes in place of that word.
- **A link instead of a file**: nothing is fetched. Ask for a file on this computer.
- **No file named**: look for videos in the project. One: use it. Several: ask which.

Ask at most one question. Say the headline, what is measured, what is a guess, and what could not be seen.
