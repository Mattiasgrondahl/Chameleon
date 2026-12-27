import { z } from "zod";
/** Most looks and bytes kept for one component. Nothing is removed to make room: the owner decides. */
export declare const MAX_RECORDS = 200;
export declare const MAX_STORE_BYTES = 200000000;
export declare const identitySchema: z.ZodObject<{
    tag: z.ZodString;
    id: z.ZodString;
    role: z.ZodString;
    type: z.ZodString;
    name: z.ZodString;
    around: z.ZodArray<z.ZodString>;
    parts: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
export type Identity = z.infer<typeof identitySchema>;
declare const recordSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    id: z.ZodString;
    seq: z.ZodNumber;
    component: z.ZodString;
    at: z.ZodISODateTime;
    label: z.ZodString;
    viewport: z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    pixelRatio: z.ZodLiteral<1>;
    colorScheme: z.ZodEnum<{
        dark: "dark";
        light: "light";
    }>;
    state: z.ZodString;
    target: z.ZodString;
    page: z.ZodString;
    browser: z.ZodString;
    tool: z.ZodString;
    identity: z.ZodObject<{
        tag: z.ZodString;
        id: z.ZodString;
        role: z.ZodString;
        type: z.ZodString;
        name: z.ZodString;
        around: z.ZodArray<z.ZodString>;
        parts: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
    box: z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    partly: z.ZodBoolean;
    fields: z.ZodObject<{
        "background-color": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-bottom-color": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-bottom-left-radius": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-bottom-right-radius": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-left-color": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-right-color": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-top-color": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-top-left-radius": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        "border-top-right-radius": z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
        color: z.ZodUnion<readonly [z.ZodObject<{
            value: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        }, z.core.$strict>, z.ZodObject<{
            no: z.ZodString;
        }, z.core.$strict>]>;
    }, z.core.$strict>;
    picture: z.ZodObject<{
        sha: z.ZodString;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    redacted: z.ZodNumber;
    digest: z.ZodString;
}, z.core.$strict>;
export type LookRecord = z.infer<typeof recordSchema>;
export type Unavailable = {
    id: string;
    unavailable: string;
};
export interface Store {
    dir: string;
    component: string;
    notes: string[];
}
export declare const inside: (path: string, folder: string) => boolean;
/** The path with links and letter case resolved, as far as it exists. */
export declare function real(path: string): string;
/** The folder all looks live in. Not in the project: they are private, and a project gets shared. */
export declare function storeRoot(projectDirs: readonly string[]): string;
export declare function realFolder(path: string, make: boolean): Promise<void>;
/** Tells projects apart without keeping their path in a file name. */
export declare const projectKey: (dir: string) => string;
/** Which folder a part of the store belongs to, so that it can be told again after the project was moved. */
export declare function nameOwner(project: string, folder: string): Promise<void>;
/** A project that was moved or renamed has another key. What was kept for it under `sub` is still there: say so. */
export declare function leftBehind(root: string, key: string, sub: string, what: string): Promise<string[]>;
/** The store of one component. `folder` is where its component file is; nothing is created until something is saved. */
export declare function openStore(folder: string, component: string, projectDirs?: readonly string[]): Promise<Store>;
export declare function readLimited(file: string, most?: number): Promise<string>;
export declare function usage(store: Store): Promise<{
    bytes: number;
    records: number;
}>;
export declare function readImage(store: Store, sha: string): Promise<Buffer>;
export type LookDraft = Omit<LookRecord, "schemaVersion" | "id" | "seq" | "component" | "picture" | "digest" | "pixelRatio"> & {
    width: number;
    height: number;
};
export declare function addLook(store: Store, folder: string, draft: LookDraft, png: Buffer): Promise<LookRecord>;
/** One saved look, checked: its form, its digest, its component and its picture. */
export declare function readLook(store: Store, id: string): Promise<{
    record: LookRecord;
    png: Buffer;
}>;
/** All looks in the order they were saved. What cannot be read is listed as unavailable, never left out. */
export declare function listLooks(store: Store): Promise<{
    looks: (LookRecord | Unavailable)[];
    notes: string[];
}>;
/** Save a passed preview. The pictures in it are given by name and come back as their content ids. */
export declare function putPlan(store: Store, folder: string, plan: object, pictures: ReadonlyMap<string, Buffer>): Promise<{
    id: string;
    saved: Record<string, unknown>;
}>;
export declare function readPlan(store: Store, id: string): Promise<Record<string, unknown>>;
/** What a removal did, and what of it the owner has to know. */
export interface Forgotten {
    removed: number;
    bytes: number;
    /** Pictures that were to go and are still there. */
    kept: number;
    /** What keeps them: it names one, or it cannot be read, so it may. */
    because: string[];
    /** Other things in the folders of the store. They were not made here, so they stay. */
    others: string[];
    /** Plans that went because their look did, and plans that cannot be read, so may be from it. */
    plans: number;
    unread: number;
}
/**
 * What forgetting one look or plan takes. Refused when there is no such thing, so that the answer before
 * "--yes" is the answer with it. The plans made from a look go with it: without it they cannot be used,
 * and they hold pictures of the page. Of a plan that cannot be read nobody can say, so it is only counted.
 */
export declare function named(store: Store, id: string): Promise<{
    record?: string;
    plans: string[];
    unread: number;
}>;
/** Remove looks or plans the owner names, and the pictures nothing uses any more. Only the CLI offers this. */
export declare function forget(store: Store, what: {
    id: string;
} | "all" | "plans"): Promise<Forgotten>;
export {};
