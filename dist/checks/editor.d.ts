import { type CheckContext, type Step } from "./page.js";
interface EditorData {
    url: string;
    viewport: {
        width: number;
        height: number;
    };
    /** Screenshot pixels per CSS px. */
    scale: number;
    sourceId: string;
    steps: Step[];
    elements: {
        s: string;
        b: [number, number, number, number];
    }[];
}
export declare function editorPage(data: EditorData, png: Buffer): string;
/** Capture the page and write the editor next to the reports. */
export declare function writeEditor(ctx: CheckContext, o: {
    url: string;
    width: number;
    height: number;
    steps?: Step[];
}): Promise<string>;
export {};
