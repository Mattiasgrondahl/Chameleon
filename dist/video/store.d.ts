import { z } from "zod";
import { type Analysis } from "./timeline.js";
/** Measurements can be made again, so the oldest go when there are too many. Lessons are never removed by themselves. */
export declare const MAX_ANALYSES = 200;
export declare const MAX_ANALYSES_BYTES = 100000000;
export declare const MAX_LESSONS = 500;
export declare const LESSON_ID: RegExp;
export declare const itemSchema: z.ZodObject<{
    id: z.ZodString;
    kind: z.ZodEnum<{
        code: "code";
        exercise: "exercise";
        explanation: "explanation";
        limitation: "limitation";
        mistake: "mistake";
        objective: "objective";
        parameter: "parameter";
        prerequisite: "prerequisite";
        shortcut: "shortcut";
        software: "software";
        step: "step";
        technique: "technique";
        troubleshooting: "troubleshooting";
        verification: "verification";
    }>;
    text: z.ZodString;
    basis: z.ZodEnum<{
        claimed: "claimed";
        inferred: "inferred";
        observed: "observed";
        uncertain: "uncertain";
        verified: "verified";
    }>;
    by: z.ZodEnum<{
        agent: "agent";
        rule: "rule";
    }>;
    start: z.ZodOptional<z.ZodNumber>;
    end: z.ZodOptional<z.ZodNumber>;
    from: z.ZodOptional<z.ZodArray<z.ZodString>>;
    scene: z.ZodOptional<z.ZodString>;
    frame: z.ZodOptional<z.ZodString>;
    name: z.ZodOptional<z.ZodString>;
    value: z.ZodOptional<z.ZodString>;
    check: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
declare const lessonSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodString;
    title: z.ZodString;
    topics: z.ZodArray<z.ZodString>;
    video: z.ZodOptional<z.ZodObject<{
        name: z.ZodString;
        sha: z.ZodString;
        durationMs: z.ZodNumber;
    }, z.core.$strict>>;
    transcript: z.ZodOptional<z.ZodObject<{
        name: z.ZodString;
        sha: z.ZodString;
        kind: z.ZodString;
        timed: z.ZodBoolean;
        pieces: z.ZodNumber;
    }, z.core.$strict>>;
    chapters: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        start: z.ZodOptional<z.ZodNumber>;
        end: z.ZodOptional<z.ZodNumber>;
        terms: z.ZodArray<z.ZodString>;
        scenes: z.ZodArray<z.ZodString>;
        pieces: z.ZodTuple<[z.ZodString, z.ZodString], null>;
    }, z.core.$strict>>;
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodEnum<{
            code: "code";
            exercise: "exercise";
            explanation: "explanation";
            limitation: "limitation";
            mistake: "mistake";
            objective: "objective";
            parameter: "parameter";
            prerequisite: "prerequisite";
            shortcut: "shortcut";
            software: "software";
            step: "step";
            technique: "technique";
            troubleshooting: "troubleshooting";
            verification: "verification";
        }>;
        text: z.ZodString;
        basis: z.ZodEnum<{
            claimed: "claimed";
            inferred: "inferred";
            observed: "observed";
            uncertain: "uncertain";
            verified: "verified";
        }>;
        by: z.ZodEnum<{
            agent: "agent";
            rule: "rule";
        }>;
        start: z.ZodOptional<z.ZodNumber>;
        end: z.ZodOptional<z.ZodNumber>;
        from: z.ZodOptional<z.ZodArray<z.ZodString>>;
        scene: z.ZodOptional<z.ZodString>;
        frame: z.ZodOptional<z.ZodString>;
        name: z.ZodOptional<z.ZodString>;
        value: z.ZodOptional<z.ZodString>;
        check: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    segments: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        start: z.ZodOptional<z.ZodNumber>;
        end: z.ZodOptional<z.ZodNumber>;
        text: z.ZodString;
        suspicious: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>>;
}, z.core.$strict>;
export type Lesson = z.output<typeof lessonSchema>;
export declare function videoRoot(projectDirs: readonly string[]): string;
/** The content, the settings and the version of the measuring: when any of them changes it is measured again. */
export declare const analysisKey: (sha: string, settings: unknown) => string;
export declare function readAnalysis(root: string, key: string, use?: boolean): Promise<Analysis | undefined>;
export declare function writeAnalysis(root: string, key: string, analysis: Analysis): Promise<void>;
/** The widest and most detailed measurement of one content, if there is one. */
export declare function findAnalysis(root: string, sha: string): Promise<Analysis | undefined>;
/** The same video with the same words is the same lesson, whatever the files are called. */
export declare const lessonId: (videoSha: string | undefined, transcriptSha: string | undefined) => string;
export declare function readLesson(root: string, id: string): Promise<Lesson | undefined>;
export declare function listLessons(root: string): Promise<{
    list: Lesson[];
    damaged: string[];
}>;
/** Change a lesson, or make it. Two runs at once wait for each other, so no note is lost. */
export declare function changeLesson(root: string, id: string, change: (was: Lesson | undefined) => Lesson): Promise<Lesson>;
export declare function readCollections(root: string): Promise<Record<string, string[]>>;
export declare const addToCollection: (root: string, name: string, id: string) => Promise<void>;
/** Removes exactly what is named. `all` is everything this file wrote, and nothing else that lies there. */
export declare function forget(root: string, what: {
    id: string;
} | {
    collection: string;
} | {
    measurements: true;
} | {
    all: true;
}): Promise<{
    lessons: number;
    measurements: number;
    collections: number;
}>;
export declare function usageOf(root: string): Promise<{
    lessons: number;
    measurements: number;
    bytes: number;
}>;
export {};
