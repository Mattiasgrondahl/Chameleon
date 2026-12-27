import { z } from "zod";
/** Steps a scenario may take. No scripts, no typing into fields, no leaving the page. */
export declare const stepSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
export type Step = z.infer<typeof stepSchema>;
export declare const viewportSchema: z.ZodObject<{
    width: z.ZodNumber;
    height: z.ZodNumber;
}, z.core.$strict>;
export declare const rectSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
}, z.core.$strict>;
