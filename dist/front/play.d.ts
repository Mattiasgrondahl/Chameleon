import { z } from "zod";
/** What a refused name should have looked like. The length is only said to a name that is too long. */
export declare const nameRule: (name: unknown, most?: number) => string;
/** Names a recipe or a command uses. */
export declare const nameSchema: z.ZodString;
declare const timing: z.ZodObject<{
    trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
    }, z.core.$strict>], "op">;
    ready: z.ZodString;
    gone: z.ZodOptional<z.ZodBoolean>;
    mostMs: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type Timing = z.infer<typeof timing>;
export declare const playSchema: z.ZodObject<{
    states: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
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
    }, z.core.$strict>], "op">>>>;
    see: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    text: z.ZodOptional<z.ZodArray<z.ZodString>>;
    list: z.ZodOptional<z.ZodObject<{
        item: z.ZodString;
        most: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    images: z.ZodOptional<z.ZodString>;
    rtl: z.ZodOptional<z.ZodBoolean>;
    loading: z.ZodOptional<z.ZodObject<{
        target: z.ZodString;
        attribute: z.ZodEnum<{
            "aria-busy": "aria-busy";
            "data-loading": "data-loading";
            "data-state": "data-state";
        }>;
        value: z.ZodString;
    }, z.core.$strict>>;
    changes: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodObject<{
        selector: z.ZodString;
        property: z.ZodString;
        value: z.ZodString;
    }, z.core.$strict>>>>;
    goal: z.ZodOptional<z.ZodObject<{
        selector: z.ZodString;
        what: z.ZodEnum<{
            height: "height";
            left: "left";
            top: "top";
            width: "width";
        }>;
        px: z.ZodNumber;
    }, z.core.$strict>>;
    timing: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
        trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
        }, z.core.$strict>], "op">;
        ready: z.ZodString;
        gone: z.ZodOptional<z.ZodBoolean>;
        mostMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>>;
}, z.core.$strict>;
export type Play = z.infer<typeof playSchema>;
/** Every content variation the engine knows. A recipe names them; it cannot bring its own. */
export declare const SCENARIOS: {
    readonly normal: "The content as it is.";
    readonly "long-label": "Names are several words longer.";
    readonly "unbroken-label": "Names are one long word without a space.";
    readonly localized: "Words are about 40% longer and have accents, as in a translation.";
    readonly rtl: "The part runs from right to left.";
    readonly "empty-list": "The list has no items.";
    readonly "one-item": "The list has one item.";
    readonly "many-items": "The list has as many items as the part file allows.";
    readonly "missing-images": "Pictures do not load.";
    readonly loading: "The loading state is on.";
    readonly "large-text": "Text is 1.3 times as large.";
};
export type Scenario = keyof typeof SCENARIOS;
export declare const SCENARIO_NAMES: Scenario[];
/** Why a part cannot be tried with a scenario, or undefined when it can. */
export declare function unsupported(play: Play | undefined, s: Scenario): string | undefined;
export {};
