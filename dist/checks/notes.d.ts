import { z } from "zod";
import type { Rect } from "../types.js";
import { type CheckContext } from "./page.js";
import { type Check, type Verdict } from "./verdict.js";
export declare const noteSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    id: z.ZodString;
    target: z.ZodString;
    tolerance: z.ZodDefault<z.ZodNumber>;
    operation: z.ZodLiteral<"move">;
    from: z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    dx: z.ZodOptional<z.ZodNumber>;
    dy: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    target: z.ZodString;
    tolerance: z.ZodDefault<z.ZodNumber>;
    operation: z.ZodLiteral<"resize">;
    from: z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    width: z.ZodOptional<z.ZodNumber>;
    height: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    target: z.ZodString;
    tolerance: z.ZodDefault<z.ZodNumber>;
    operation: z.ZodLiteral<"align">;
    edge: z.ZodEnum<{
        bottom: "bottom";
        "center-x": "center-x";
        "center-y": "center-y";
        left: "left";
        right: "right";
        top: "top";
    }>;
    anchor: z.ZodString;
    anchorEdge: z.ZodOptional<z.ZodEnum<{
        bottom: "bottom";
        "center-x": "center-x";
        "center-y": "center-y";
        left: "left";
        right: "right";
        top: "top";
    }>>;
    offset: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    target: z.ZodString;
    tolerance: z.ZodDefault<z.ZodNumber>;
    operation: z.ZodLiteral<"gap">;
    anchor: z.ZodString;
    axis: z.ZodEnum<{
        x: "x";
        y: "y";
    }>;
    size: z.ZodNumber;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    target: z.ZodString;
    tolerance: z.ZodDefault<z.ZodNumber>;
    operation: z.ZodLiteral<"preserve">;
    from: z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    operation: z.ZodLiteral<"note">;
    target: z.ZodOptional<z.ZodString>;
    text: z.ZodString;
}, z.core.$strict>], "operation">;
export type Note = z.infer<typeof noteSchema>;
export declare const notesSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    url: z.ZodString;
    viewport: z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    sourceId: z.ZodOptional<z.ZodString>;
    steps: z.ZodDefault<z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        op: z.ZodLiteral<"click">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"hover">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"focus">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"key">;
        key: z.ZodEnum<{
            ArrowDown: "ArrowDown";
            ArrowLeft: "ArrowLeft";
            ArrowRight: "ArrowRight";
            ArrowUp: "ArrowUp";
            End: "End";
            Enter: "Enter";
            Escape: "Escape";
            Home: "Home";
            "Shift+Tab": "Shift+Tab";
            Space: "Space";
            Tab: "Tab";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitVisible">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitHidden">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>], "op">>>;
    lock: z.ZodOptional<z.ZodString>;
    notes: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        id: z.ZodString;
        target: z.ZodString;
        tolerance: z.ZodDefault<z.ZodNumber>;
        operation: z.ZodLiteral<"move">;
        from: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>;
        dx: z.ZodOptional<z.ZodNumber>;
        dy: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        target: z.ZodString;
        tolerance: z.ZodDefault<z.ZodNumber>;
        operation: z.ZodLiteral<"resize">;
        from: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>;
        width: z.ZodOptional<z.ZodNumber>;
        height: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        target: z.ZodString;
        tolerance: z.ZodDefault<z.ZodNumber>;
        operation: z.ZodLiteral<"align">;
        edge: z.ZodEnum<{
            bottom: "bottom";
            "center-x": "center-x";
            "center-y": "center-y";
            left: "left";
            right: "right";
            top: "top";
        }>;
        anchor: z.ZodString;
        anchorEdge: z.ZodOptional<z.ZodEnum<{
            bottom: "bottom";
            "center-x": "center-x";
            "center-y": "center-y";
            left: "left";
            right: "right";
            top: "top";
        }>>;
        offset: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        target: z.ZodString;
        tolerance: z.ZodDefault<z.ZodNumber>;
        operation: z.ZodLiteral<"gap">;
        anchor: z.ZodString;
        axis: z.ZodEnum<{
            x: "x";
            y: "y";
        }>;
        size: z.ZodNumber;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        target: z.ZodString;
        tolerance: z.ZodDefault<z.ZodNumber>;
        operation: z.ZodLiteral<"preserve">;
        from: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        operation: z.ZodLiteral<"note">;
        target: z.ZodOptional<z.ZodString>;
        text: z.ZodString;
    }, z.core.$strict>], "operation">>;
}, z.core.$strict>;
export type NotesSpec = z.infer<typeof notesSchema>;
export interface NotesResult {
    verdict: Verdict;
    checks: Check[];
    evidence: string[];
    notes: string[];
}
/** One goal against the boxes of the page now. */
export declare function checkNote(n: Note, boxes: ReadonlyMap<string, {
    count: number;
    box?: Rect;
}>): Check & {
    want?: Rect;
};
export declare function checkNotes(ctx: CheckContext, spec: NotesSpec): Promise<NotesResult>;
