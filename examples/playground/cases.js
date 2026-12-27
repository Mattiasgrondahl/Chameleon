// Made by scripts/build-playground.ts with the real engine. Do not edit by hand.
window.playground = {
 "version": "0.2.0",
 "cases": {
  "clean": {
   "title": "The correct page",
   "found": [],
   "more": 0,
   "smaller": 0,
   "after": "Nothing was found, so nothing was corrected."
  },
  "cap-960": {
   "title": "Too narrow",
   "found": [
    "The width is wrong: design width ≈ 1120px, page width 960px (#inventory)."
   ],
   "more": 0,
   "smaller": 15,
   "after": "The engine proposed \"max-width: 1120px\" on #inventory. Tried in a throwaway page: no difference is left."
  },
  "cap-960-odd": {
   "title": "Too narrow, and one wrong colour",
   "found": [
    "The width is wrong: design width ≈ 1120px, page width 960px (#inventory)."
   ],
   "more": 0,
   "smaller": 15,
   "after": "The engine proposed \"max-width: 1120px\" on #inventory. Tried in a throwaway page: not all right yet, 1 difference is left. This area looks different from the design: the changed pixels are about #7d9cee in the design and #ffffff on your page (#item-moon-kite > img)."
  },
  "odd": {
   "title": "One wrong colour",
   "found": [
    "This area looks different from the design: the changed pixels are about #7d9cee in the design and #ffffff on your page (#item-moon-kite > img)."
   ],
   "more": 0,
   "smaller": 0,
   "after": "The engine proposed no change that held in a trial, so nothing was corrected."
  },
  "at-390-cap-960": {
   "title": "Too narrow, on a phone",
   "found": [],
   "more": 0,
   "smaller": 0,
   "after": "Nothing was found, so nothing was corrected."
  },
  "pad-40": {
   "title": "Too much space inside",
   "found": [
    "The padding is off: design padding left ≈ 20px, right ≈ 20px, page padding left 40px, right 40px (#inventory).",
    "The padding is off: design padding top ≈ 20px, right ≈ 20px, bottom ≈ 20px, left ≈ 20px, page padding top 40px, right 40px, bottom 40px, left 40px (#inventory)."
   ],
   "more": 0,
   "smaller": 19,
   "after": "The engine proposed \"padding-bottom: 20px\" on #inventory. Tried in a throwaway page: not all right yet, 2 differences are left. The padding is off: design padding left ≈ 20px, right ≈ 20px, page padding left 40px, right 40px (#inventory)."
  },
  "gap-28": {
   "title": "Gaps too wide",
   "found": [
    "The gap is off: design horizontal gap between the items ≈ 12px; each item about 12px wider as a result, since they share the row's width, page gap 28px (measured between the item boxes); item offsets grow by about -4px per item, from 0px to -12px (#grid)."
   ],
   "more": 0,
   "smaller": 10,
   "after": "The engine proposed \"gap: 12px 12px\" on #grid. Tried in a throwaway page: no difference is left."
  },
  "line-ff8a3c": {
   "title": "Wrong border colour",
   "found": [
    "The border color is different: design border-color ≈ #3d5277, page border-color #ff8a3c (#inventory)."
   ],
   "more": 0,
   "smaller": 0,
   "after": "The engine proposed \"border-color: #3d5277\" on #inventory. Tried in a throwaway page: no difference is left."
  },
  "long": {
   "title": "Long names",
   "found": [
    "This text or its box may be different: \"Coral Key of the Forgotten Lighthouse Keeper's Winter Collection\" is at the same place, but the letters do not line up with the reference: its wording or its font may differ (rough guess) (#item-coral-key > span.name).",
    "This text or its box may be different: \"Moon Kite of the Forgotten Lighthouse Keeper's Winter Collection\" is at the same place, but the letters do not line up with the reference: its wording or its font may differ (rough guess) (#item-moon-kite > span.name).",
    "This text or its box may be different: \"Fern Cloak of the Forgotten Lighthouse Keeper's Winter Collection\" is at the same place, but the letters do not line up with the reference: its wording or its font may differ (rough guess) (#item-fern-cloak > span.name).",
    "This text or its box may be different: \"Tin Compass of the Forgotten Lighthouse Keeper's Winter Collection\" is at the same place, but the letters do not line up with the reference: its wording or its font may differ (rough guess) (#item-tin-compass > span.name)."
   ],
   "more": 4,
   "smaller": 0,
   "after": "The engine proposed no change that held in a trial, so nothing was corrected."
  },
  "at-390-long": {
   "title": "Long names, on a phone",
   "found": [
    "This text or its box may be different: \"Fern Cloak of the Forgotten Lighthouse Keeper's Winter Collection\" differs from the reference here (extra, missing or changed characters) (rough guess) (#item-fern-cloak > span.name).",
    "This text or its box may be different: \"Tin Compass of the Forgotten Lighthouse Keeper's Winter Collection\" differs from the reference here (extra, missing or changed characters) (rough guess) (#item-tin-compass > span.name).",
    "This text or its box may be different: \"Salt Lantern of the Forgotten Lighthouse Keeper's Winter Collection\" differs from the reference here (extra, missing or changed characters) (rough guess) (#item-salt-lantern > span.name).",
    "This text or its box may be different: \"Clay Whistle of the Forgotten Lighthouse Keeper's Winter Collection\" differs from the reference here (extra, missing or changed characters) (rough guess) (#item-clay-whistle > span.name)."
   ],
   "more": 4,
   "smaller": 0,
   "after": "The engine proposed no change that held in a trial, so nothing was corrected."
  },
  "no-art": {
   "title": "Pictures missing",
   "found": [
    "This part may have moved, changed or be missing: it was not found within 160px of its place in the design (rough guess) (#item-coral-key > img).",
    "This part may have moved, changed or be missing: it was not found within 160px of its place in the design (rough guess) (#item-moon-kite > img).",
    "This part may have moved, changed or be missing: it was not found within 160px of its place in the design (rough guess) (#item-fern-cloak > img).",
    "This part may have moved, changed or be missing: it was not found within 48px of its place in the design (rough guess) (#item-tin-compass > img)."
   ],
   "more": 4,
   "smaller": 0,
   "after": "The engine proposed no change that held in a trial, so nothing was corrected."
  }
 },
 "settings": [
  "The message lies on top of the page, and nothing makes room for a long text.",
  "#save is covered by p#notice: about 80% of it cannot be seen in a window of 390 px with a long message. 3 other combinations of window and text are fine.",
  "\"position: static; width: auto; margin-top: 16px\" on #notice was tried in a throwaway page. This proposal was written for the demo; the engine only checked it. Nothing is covered or cut off in the 4 combinations."
 ]
};
