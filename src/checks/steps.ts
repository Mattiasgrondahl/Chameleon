// The words a spec may use for a step, a window and a box. Apart from page.ts, which loads the browser library.
import { z } from "zod";

const selector = z.string().min(1).max(400);
const ms = z.number().int().min(1).max(30_000);

/** Steps a scenario may take. No scripts, no typing into fields, no leaving the page. */
export const stepSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("click"), target: selector, timeoutMs: ms.optional() }).strict(),
  z.object({ op: z.literal("hover"), target: selector, timeoutMs: ms.optional() }).strict(),
  z.object({ op: z.literal("focus"), target: selector, timeoutMs: ms.optional() }).strict(),
  z.object({ op: z.literal("key"), key: z.enum(["Tab", "Shift+Tab", "Enter", "Escape", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]) }).strict(),
  z.object({ op: z.literal("waitVisible"), target: selector, timeoutMs: ms.optional() }).strict(),
  z.object({ op: z.literal("waitHidden"), target: selector, timeoutMs: ms.optional() }).strict(),
]);
export type Step = z.infer<typeof stepSchema>;

export const viewportSchema = z.object({ width: z.number().int().min(1).max(10_000), height: z.number().int().min(1).max(10_000) }).strict();
export const rectSchema = z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() }).strict();
