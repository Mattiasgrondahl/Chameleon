import type { CaptureSession } from "../capture.js";
import type { Play, Scenario } from "../front/play.js";
/**
 * How many places were changed. 0: the page has nothing of the kind, so the scenario says nothing about it.
 * -1: some of it cannot be reached.
 */
export declare function swapContent(s: CaptureSession, target: string, play: Play | undefined, scenario: Scenario): Promise<number>;
/** Whether what was put in is still there. A page that draws itself again from its own data undoes it. */
export declare function stillSwapped(s: CaptureSession, play: Play | undefined, scenario: Scenario): Promise<boolean>;
