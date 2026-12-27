import { z } from "zod";
import { type CheckContext } from "../checks/page.js";
import { type LoadedPart } from "./part.js";
export declare const RECIPES_DIR = "design-checks/recipes";
/** What a recipe can be about. */
export declare const TASKS: readonly ["check", "chaos", "preview", "speed"];
export declare const recipeSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    name: z.ZodString;
    targetKey: z.ZodString;
    task: z.ZodEnum<{
        chaos: "chaos";
        check: "check";
        preview: "preview";
        speed: "speed";
    }>;
    viewports: z.ZodDefault<z.ZodArray<z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>>;
    states: z.ZodDefault<z.ZodArray<z.ZodString>>;
    scenarios: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        "empty-list": "empty-list";
        "large-text": "large-text";
        loading: "loading";
        localized: "localized";
        "long-label": "long-label";
        "many-items": "many-items";
        "missing-images": "missing-images";
        normal: "normal";
        "one-item": "one-item";
        rtl: "rtl";
        "unbroken-label": "unbroken-label";
    }>>>;
    use: z.ZodDefault<z.ZodArray<z.ZodString>>;
    requiredChecks: z.ZodDefault<z.ZodArray<z.ZodString>>;
    budget: z.ZodDefault<z.ZodEnum<{
        deep: "deep";
        quick: "quick";
        standard: "standard";
    }>>;
    sweep: z.ZodOptional<z.ZodLiteral<true>>;
}, z.core.$strict>;
export type Recipe = z.output<typeof recipeSchema>;
export declare const recipeNames: (baseDir: string) => Promise<string[]>;
export declare function loadRecipe(ctx: CheckContext, name: string): Promise<{
    recipe: Recipe;
    part: LoadedPart;
}>;
/** Write a recipe, because the owner asked for it. An existing one is only replaced by the same check. */
export declare function saveRecipe(ctx: CheckContext, input: z.input<typeof recipeSchema>): Promise<string>;
