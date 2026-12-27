import type { Check } from "../checks/verdict.js";
import type { Rect } from "../types.js";
import { type FieldValues, type RewindStatus } from "./spec.js";
export interface TimelineShot {
    width: number;
    png: Buffer;
}
export interface TimelineData {
    component: string;
    target: string;
    state: string;
    scheme: string;
    viewport: {
        width: number;
        height: number;
    };
    /** The component file, as typed in a command. */
    file: string;
    total: number;
    /** Saved looks that cannot be read. */
    missing: number;
    looks: {
        id: string;
        at: string;
        label: string;
        state: string;
        scheme: string;
        box: Rect;
        fields: FieldValues;
        other?: string;
        png: Buffer;
        thumb: Buffer;
    }[];
    today?: {
        png: Buffer;
        box: Rect;
        fields: FieldValues;
    };
    /** After an edit, "today" is the page the preview was made on. */
    todayIsBefore: boolean;
    preview?: {
        look: string;
        paint: readonly {
            field: string;
            value: string | number;
            from: string | number;
        }[];
        shots: TimelineShot[];
        checks: readonly Check[];
        status: RewindStatus;
        plan?: string;
    };
    verified?: {
        status: RewindStatus;
        checks: readonly Check[];
        shots: TimelineShot[];
    };
}
export declare function writeTimeline(d: TimelineData): string;
