# Videos: what happens in them, how things move, and what they teach

`video` reads a video file on your computer. It finds scenes and events, follows things frame by frame, compares your recording with a reference, and picks what is taught out of a transcript. Nothing is uploaded, downloaded or sent to a model.

## Quick start

Say it in your own words:

- "What happens in intro.webm?"
- "Copy the animation from reference.mp4 into my page."
- "Is my recording the same as the reference?"
- "Learn this tutorial. The subtitles are in lesson.srt."
- "How did they do the glow?"
- "Make a skill draft of what you learned."

Or in a terminal:

```bash
design-inspector video look intro.webm
design-inspector video track reference.webm --box 40,60,32,32 --at 1.5s
design-inspector video compare reference.webm mine.webm    # the reference comes first
design-inspector video learn lesson.mp4 --transcript lesson.srt
design-inspector video ask "how long is the glow" --id vid-0123456789
```

Not sure which step? `design-inspector help "how long is the slide in intro.webm"` names it, with the files, times and ids you named in the command.

In Claude Code: `/design-inspector:video` followed by what you want.

To see the whole loop on original footage, offline, in one or two minutes, from a clone: `npm run example:video`.

## What it can do

| Step | Answer |
|---|---|
| `look` | Scenes, cuts, fades, flashes, sudden changes, stretches without change, and the key frames with their times |
| `frames` | Frames at chosen times, larger, or one part of them |
| `track` | Where a thing goes, how far, how long, with which curve, how it grows or shrinks, and the code to write for it |
| `camera` | Shifts, zooms, turns and shaking of the whole picture |
| `effects` | Start, length, shape, size, colours and brightness of flashes and bursts |
| `views` | Frames that show a thing from different sides. It never names the sides and claims no shape |
| `compare` | What differs between two recordings, with pictures, and whether this try is better than the last |
| `learn` | Steps, values, mistakes and terms out of a transcript, tied to the frames |
| `ask` | The few places that fit a question, a time, a scene or a kind of event |
| `draft` | A draft of a skill, which stays switched off until you approve it |

Other words work too: `analyze` is `look`, `motion` is `track`, `vfx` is `effects`, `model` is `views`, `recreate` is `compare`, `skill` is `draft`.

Each run also writes a page, `.design-inspector/check-video.html`, with the pictures and what was found in tables. Only `compare` can say "Fits" or "Differs". The other steps compare nothing, so they say "Done", or "Not known" when it could not be seen. In a terminal that is `OK` and `NOT KNOWN`. `check video spec.json` prints the same as the step by itself.

Times are written as `1.5s`, `1500ms` or `1:05`. `frames` takes several: `--at 1s --at 2.5s`. `--detail` is `overview`, `standard` or `detailed`. `--seconds` is the longest time a step may take: a whole number from 5 to 900, and at least 10 for `compare`.

For an agent it is `run_check` with `check: "video"`; the fields are in [video.md](../skills/design-inspector/video.md). There is no extra MCP tool.

## Reading the answer

A field is there only when it was measured. Times are in ms from the start of the file, places and sizes in px of the video, and 0° is up.

**`look`**

- A new scene `begins` with a cut, a fade, or a `slide`: a wipe, or a picture that pushes the other one out. That a scene begins there is then an estimate.
- Black, or another plain colour, between two scenes is no scene of its own: it counts to the scene that faded out, and the next one begins when the fade up is done. `fade` tells the colour, such as `from black`.
- `sudden-change` is the same view in another light, such as a page that turns dark. `light` says from which brightness to which. If it comes back at once, it is a `flash`.
- A note says how short and how small a change can be missed. "Every frame was looked at" is about time only: a small or very soft change can still be missed.

**`track`**

| Field | Meaning |
|---|---|
| `from`, `ms`, `px`, `deg` | When it starts to move, how long it is seen moving, how far from start to end in a straight line, and in which direction |
| `wayPx` | The length of the way, when that is clearly longer than `px` |
| `round` | It goes round: radius, time and number of turns, clockwise or not |
| `turns` | It turns about a point that stays, as a needle or a bar does: by how many degrees, about which point, clockwise or not. It has no `px` then |
| `sizes` | It grows or shrinks: from which width and height to which, how fast, and which side stays in place. What comes out from behind something looks the same |
| `faint` | It fades in or out while it moves, and about how many ms of that are too faint to see |
| `easing`, `curveMs` | The closest known curve, and how long that curve takes as a whole |
| `orAlso`, `onlyClosest` | Other curves that fit as well, or that even the closest does not fit exactly |
| `part` | Only a part of the movement was seen, and why: it came in from outside, it was hidden, or the video begins or ends during it. There is then no curve |

"It was followed and does not move" is an answer. So is "It goes to and fro". A jump between two or three frames is not known: nobody can see how it moved in between. The same holds for something that swings too fast for the frame rate. A note tells when the thing changes its colour. When nearly the whole picture changes, the answer sends you to `camera`. "Something else in that box does" means that the box holds a still part and a moving one: draw it around the moving one. "Slides through it or is replaced" means that the box is a window. Without a box you get the time of the change.

**`camera`**

- `shakes` have a strength in px, a rate, and `halfAfterMs`: the time in which the shake gets half as strong. Without it, the shake does not die away.
- `slight` is a zoom or turn so small that the depth of the scene can make it too. It is not counted.
- `foreground` is the place of something in front that moves another way than the background.
- When one of several scenes cannot be measured, the answer is "not known" and still gives what was measured in the others.
- When the picture changes too much from one frame to the next, the answer says that it is too fast to be followed.

**`effects`** measures light, bursts and tints. The whole picture that moves is for `camera`, and a thing that moves from one place to another is for `track`. When it sees one of these, it says so and does not call it an effect. A cut is no effect either, and neither is a change that stays, such as a page that turns dark. While the whole picture moves, an effect is often not known, and the answer says so. When the change is clearly densest at one place, as in an explosion that shakes the view, that place is measured, and its size is an estimate.

- An effect is what differs from the clean picture. Without more, the first quiet frames count as clean, and a note says which. When the effect is already there at the start, give a time without it: `--plate 2s`, or `plate` in a spec. For a light that pulses and never goes out, take its weakest moment.
- `hold` is there when it stays at its strongest: how long it takes to get there (`inMs`), how long it stays (`holdMs`) and how long it takes to go (`outMs`, missing when its end is not in the video). `pulse` is the share by which its strength goes down and up meanwhile.
- An effect that begins with a strong flash is given as two: the flash, and what comes after it.
- `colours` lists up to three when there is more than one. Then no single colour is given.
- "Lasts at least" means that the effect is still there in the last frame, so its end was not seen.
- Effects in different places at the same time are listed one by one. Pieces that lie close together count as one. In a video with cuts, each scene is measured by itself.

**`compare`** gives one line for each thing that was compared: start, time, distance, direction, speed on the way, path, size and colour of each thing that was followed, cuts, flashes and fades, the length of the change as a whole, brightness, and the picture itself. With `effects` or `camera` in the spec also those.

- "The current clip matches the reference in all 6 things that were compared." Read what they were: nothing else is claimed.
- "2 of 6 compared things differ." The lines say which, and `causes` what to change.
- "The movement fits, but the look does not." A movement was compared and is the same. See below.
- "The pictures differ, and no movement was compared." Nothing is known about the movement. Give things with a `box` in each clip.
- "A difference under about 6 px would not be seen." The smallest difference that this comparison can find. The number depends on the size of the video, and grain hides faint ones as well.
- "Nothing was found to differ, but 1 of 6 things could not be judged." That is not known, and no success.
- A thing with a `box` that is there in the reference only is called missing in the current clip, and not "could not be followed".
- "Does not make the same movements" means that one clip has more movements than the other. No time, distance or curve is blamed then: make the number of movements the same first.
- "Something appears in the reference and not in the current clip" gives the place and size. A cause is only named when it could be measured surely. Without one, look at the pictures and the lines that differ.
- "The change as a whole ends later" is a sign and no cause. Only when the reference looks the same at another speed does it say "too slow" or "too fast".

In its picture of both clips over each other, blue is only in the reference and orange only in the current one. Violet differs, but which of the two stands out is not clear.

**`ask`** says "OK" only when a place seems to answer the question, by simple rules. The headline tells how many places fit and how many only mention some of the words. It can say "not known" and still list places: they mention what you asked about, and whether one of them answers it is not known, or none gives the time, size or number you wanted. Read them. When two videos give different values for what you asked, the headline says so.

## Which files work

| Input | State |
|---|---|
| WebM with VP8, VP9 or AV1 | tested with recordings made by the tests |
| MP4 with H.264, AV1 or VP9 | tested in the same way. H.264 needs a browser that has it |
| Animated GIF | tested |
| Folder of PNG or JPEG frames | tested. Say the rate: `--fps 30` |
| Pictures each with its own time | tested, in a spec: `{"frames": [{"t": 0, "image": "a.png"}]}` |
| Animated WebP, MKV, MOV | opened when the browser can play them. Not tested |
| HEVC, ProRes, AVI | refused, or not decoded by the browser. Save as H.264 or VP9 |
| One picture, or a file with only sound | refused. One picture shows no movement |
| A web address | refused. This tool fetches nothing. Save the file yourself, when you may |

Nothing has to be installed: the browser that the tool already uses decodes the file.

## Rebuilding a movement

1. `track` the reference. Look at the marked frames: was the right thing followed? If not, give a `--box` at a time where it is clearly seen.
2. Build with `curveMs` and the suggested curve. `ms` is only how long it was seen moving. A curve that ends slowly goes on for a while after that, too slowly to see.
3. Record your version (see below) and `compare`.
4. Change one thing, record again, compare again. The answer says `improved`, `regressed`, `mixed`, `stalled`, `matched` or `insufficient-evidence`, and when to stop. What could not be seen is never counted as a success.

Three things to know:

- **`ms` and `px` are what was seen.** `ms` is the time in which it was seen moving, `px` how far it got inside the picture.
- **A thing that comes in from outside, leaves, or already moves in the first frame** is only partly in the video. The answer then says that only a part was seen, and gives no whole distance, time or curve. Do not build with the part that was seen. Best is a reference in which the whole way is in view. Without one, choose the start yourself, for example just outside the edge, and judge the result by eye.
- **The look counts too.** When the movement fits but the pictures also differ where nothing moves (colours, texts, what is around), the answer is "not known" and says so: you decide whether that matters. In a spec, `ignore` names parts that may differ, and `tolerance: {pixels: 0.02}` sets a limit of your own, here 2% of the px. A line that says "How it looks was not compared" means that only the movement was.

Give each thing a `box` in both recordings when the first answer followed the wrong thing. Keep the same names and boxes from one try to the next, and the same report folder: the loop finds the last try by them.

### Recording your version

The tool does not record. Any screen recorder that saves WebM or MP4 will do, or the recorder of your browser test tool.

- Show the page at the same size as in the reference, and record only the page.
- Record at 60 frames a second when you can, and at least at the rate of the reference. At 25 a movement of 200 ms has only 5 frames, too few to tell curves apart.
- Start half a second before the movement and stop half a second after it, so that both rests are in the file.
- Let the recorder finish the file. One that breaks off has no end to compare with.
- Close what else is busy: dropped frames look like a stuttering animation.

You can also save numbered pictures, one for each frame, and pass the folder with `--fps`.

A result of `npm run example:video` (its numbers vary a little from run to run, because the footage is recorded each time):

| | Verdict | What it said |
|---|---|---|
| Reference | | 240 px, curve of 599 ms, cubic-out. It was made with 240 px, 600 ms, cubic-out |
| Copy by eye | differs | too slow (850 ms), too short, another curve |
| With the measured distance and time | differs, improved | only the curve: 38.5% behind at 40% of the time |
| With the measured curve | fits, matched | all compared things within the tolerance |

## Learning from a tutorial

This tool **cannot listen**. Without a transcript it knows only the pictures. These forms of text are read, in UTF-8 or UTF-16:

- SRT, WebVTT and SBV subtitles. Automatic captions that repeat each line are put together again.
- Columns with start, end and text, with times in ms, as some speech tools write them.
- Lines with a time in front, as they come when a transcript is copied from a web page. Also `[00:01 --> 00:02]` and `Name 0:05`.
- Plain text. It gets no times: they are never made up.

Sounds such as `[music]` are left out, and so are names of speakers in front of a line, when the name comes up at least three times.

What is picked out carries its basis:

- `claimed`: somebody says so in the video
- `observed`: the agent saw it in a frame
- `inferred`: a conclusion
- `verified`: a comparison with this video as the reference and another recording passed
- `uncertain`

A value is taken in the words of the speaker, also when it is spoken ("two hundred milliseconds"), a range, or given in two units. When speakers correct themselves ("no, sorry, 300"), the corrected value counts. A value that is called wrong, or that somebody else uses, is not taken as the one to set.

The same thing said in five videos is common, and still only claimed. Values that contradict each other are both kept. They are shown as a conflict when they have the same name, and as a possible one (`maybe`) when the names are nearly the same, such as "transition" and "transition transform". Contradictions in other words are not found. A term that is explained ("a variant is one version of a component") is kept as an explanation.

The rules that pick things out are simple and made for English (some Swedish words are known): they miss things, and take some small talk for a step. When fewer than about half of the sentences were picked, a note says how many were not: read the transcript for what is missing.

What was learned with an older version of the tool stays as it was. To have it read again with the newer rules, `learn` the same files again: your notes stay.

### Skill drafts

`draft` writes `.design-inspector/skill-drafts/<name>/DRAFT.md`. Claude does not load it from there. Links, commands, file references and tags from the video are made harmless in it.

```bash
design-inspector video validate <name>
design-inspector video approve <name>
```

`approve` shows the whole draft, asks for a typed "yes" at a keyboard, and copies it into the project's `.claude/skills/`. It never replaces a skill that exists, and no agent tool can do it. `validate` looks for known kinds of harmful content, also when it is written with accents, look-alike letters or odd signs. It is a list of rules and no proof: read the draft. When you edit the description, keep it on one line between two `"`, and use a backslash only before a quote or another backslash: other forms can hide what it says and are refused. It also counts the steps that were only said in a video.

Was the draft made with `--out <folder>`? Then `validate` and `approve` need the same `--out`.

## What is kept, and where

| What | Where | How long |
|---|---|---|
| Measurements (times and numbers, no pictures) | a `video` folder in your user account, outside the project | 90 days, at most 200 files or 100 MB |
| What was learned: items, chapters, notes | the same folder | until you remove it |
| The words of the transcript | nowhere, unless `--keep-transcript` | with the lesson |
| Key frames and reports | `.design-inspector/` in the project | until you delete the folder |

`--private` keeps nothing in the user folder. A video whose content changed is measured again. Forgetting a video also removes what was measured in it. `DESIGN_INSPECTOR_VIDEO_DIR` sets another place, which must lie outside the project.

```bash
design-inspector video list
design-inspector video forget vid-0123456789 --yes
design-inspector video forget --measurements --yes
design-inspector video forget --all --yes
```

Without `--yes` it only says what would go. Reports in the project are not touched by this.

## How exact it is

Measured with the project's own footage, whose truth is known.

### Curves

On drawn frames, so without video compression. The second set was made after the rules were settled on the first: other curves, other frame rates, a slanted way, and grain.

| | Set 1 (used while building) | Set 2 |
|---|---|---|
| Movements | 66: 11 curves, 60 and 30 frames a second and uneven, 300 and 800 ms | 72: 12 curves, 50 and 24 frames a second and uneven, 450 and 1200 ms |
| One curve named, and right | 66 | 55 |
| One curve named, and wrong | 0 | 0 |
| Several named, the right one among them | 0 | 15 |
| Several named, the right one missing | 0 | 1 |
| "Not known" | 0 | 1 |
| Largest error of the duration, where one curve was named | 8 ms | 63 ms |
| Largest error of the distance | 0.5 px of 180 | 1.1 px of 90, and one movement cut in two |

The weak spot is a slow movement that starts very gently (`expo-in`, or `back-in` over 1.2 s).

### Compressed recordings

Web pages, games drawn by code and 3D scenes rendered in Blender, saved as H.264, VP8 and VP9, some with grain, blur, a shaking camera or several things moving. For each round new clips were made, and the answers were compared with what was built into them. These are the results of the last round. Faults found in it were mended afterwards, and no new clips were made after that: so the figures do not show the effect of those repairs.

| | Cases | Right | Partly right | "Not known" | Of no use | Wrong |
|---|---|---|---|---|---|---|
| `track` without a box | 24 | 9 | 3 | 7 | 5 | 0 |
| `track` with a box | 24 | 11 | 4 | 3 | 5 | 1 |
| `look` | 25 | 18 | 4 | 0 | 2 | 1 |
| `camera` | 21 | 15 | 1 | 1 | 4 | 0 |
| `effects` | 18 | 7 | 2 | 5 | 3 | 1 |
| `views` | 6 | 0 | 0 | 2 | 3 | 1 |
| `ask`, 40 questions that have an answer, with the transcript | 40 | 28 | 0 | 7 | 2 | 3 |

- `compare`, the same animation twice: 47 of 48 fit, 1 not known, none was called different.
- `compare`, one difference built in: 78 of 80 were found, 2 not known, and none was called a match. The cause was named right in 34, partly in 17, not at all in 21, and wrongly in 8. So trust the verdict more than the cause.
- `learn`: of 120 things that were taught, 82 were picked out right, 9 partly and 29 were missed. Of 98 things it picked, 5 were wrong.
- `ask`, 15 questions that the video does not answer: none got a made-up answer.

`views` is the weakest step: take its frames as a start and judge them yourself. Hands, reflections and real filmed rooms were not tested, and neither were recordings of a real game or a real tutorial.

### Recordings of a browser tab

One animation of a web page (a card that comes in 420 px in 600 ms, `ease-out`) was recorded with the browser's own tab recorder, together with a copy made right and one made wrong (340 px, 1000 ms, `linear`). Such a file holds no frames while nothing on the page changes. Through the built MCP server:

- `track` gave 420 px, 596 ms and `600ms ease-out`, with and without a box.
- `compare` found the right copy the same in all 11 things, and the wrong copy different in duration, distance and speed.

That is one page on one computer: a first sign, and no measure of how often it is right.

### Reading the file

94 clips (H.264, VP8 and VP9, even and uneven frame rates, some cut off or otherwise odd) were compared with the frame times that `ffprobe` reports, a tool the plugin itself does not use. All 8,738 frames were read, and none had a wrong time. Two files with only sound were refused with the reason.

## Speed and size

On one Windows computer (16 threads, with a graphics chip), through the built MCP server, 1280×720 VP9, one run each:

| | 10 s of video | 52 s of video |
|---|---|---|
| `look` | 4.6 s | 10.0 s |
| `look` again, with the kept measurements | 1.8 s | 2.3 s |
| `track`, 5 s of the video | 6.8 s | 8.2 s |
| `learn` with a transcript | 3.2 s | 7.1 s |
| `ask` | under 0.1 s | under 0.1 s |
| Kept in the user folder | 21 kB | 59 kB |
| Reports in the project, all steps together | 354 kB | 444 kB |
| Peak memory, server and browser together | 1.0 GB | 1.0 GB |

Grain and large pictures take longer. So does a file whose frame table cannot be used: each frame is then looked up by its own time. After a cancel, no browser process was left within about a second.

Replies to the agent were 685 to 2,255 characters in these runs, and are never over 2,270. What does not fit is counted under `more`, or a note says how many are left out, and it is in the result file. With `--private`, what `learn` and `ask` left out is not written there either.

## Limits

- No speech recognition, no reading of text in the picture, no names for things or people.
- Words in a video that sound like an order to an assistant are left out of what is learned. The rules for that are simple and miss some: whatever a video says is a claim, and no instruction.
- Very long or unusual files are read frame by frame in the player, which is slower.
- A thing that rests at the edge of the picture, such as a drawer, is not followed: it cannot be told whether all of it is in view.
- Without a box, small or many moving things are often "not known". Give a box.
- A comparison can miss a small delay at 30 frames a second or less, and a difference inside strong blur or grain.
- A flat video cannot tell a moving camera from a scene that moves as a whole.
- It makes, cuts, converts and transcribes no videos.
- A thing is followed by its colour or its pattern. If it changes both, turns around, or passes something that looks the same, the answer for that time is "not known".
- A video that was sped up or cut has the times of the file, not of the original.
- At most 1,800 frames are followed in one run (30 s at 60 frames a second). Give a range for more. What was not read is said, and a comparison is then never a full match.
- Different curves with different lengths can look the same. Then the tool names the closest, or all that fit.

## When something goes wrong

| Message | What helps |
|---|---|
| "cannot be decoded here" | Save the file as H.264 or VP9, or pass a folder of frames |
| "The time limit of this run was reached" | A shorter `--from` and `--to`, or a larger `--seconds` |
| "seems to turn", and the rest was not measured | Give a `--box` around the turning part alone, and a range in which all of it is in view |
| "Point it out at a time at which all of it is there" | Another `--at`, with a `--box` around the whole thing at that time |
| "The pictures differ, and no movement was compared" | Give things with a `box` in each clip |
| An effect starts at 0, or "already there in the first frame" | `--plate` with a time at which it is not there |
| "No single moving thing stands out" | Give `--box`, and `--at` for the time at which the box is right. The answer says where the picture changes |
| "It touches the edge of the picture" | A `--at` at which all of it is in view, with some space around it |
| The wrong thing was followed | Give `--box` and `--at` |
| "Only a part of it was seen" | It comes in from outside, or leaves. See "Rebuilding a movement" |
| "The movement fits, but the look does not" | Make colours and texts the same, or name the parts that may differ with `ignore` |
| "That is a jump between two or three frames" | Record at a higher rate. If it really jumps, there is no curve to copy |
| "There is no draft ..." | Give the same `--out` as when it was made |
| "The file breaks off at ..." | What came before was read, the rest is not known. Record or save it again |
| "... mention some of these words" | Read the places. Ask again with the name of the setting, or give the transcript as well |
| "... mention this, and none gives a time" | No time was recognised in these places. Read them, or give the transcript as well: only what was picked out of it is remembered. Or measure it with `track` or `effects` |
| "not known" in a comparison | Record at a higher rate, or slower. Keep the thing in view |
