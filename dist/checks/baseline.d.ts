/** The folder for approved files, in the project, meant to be committed. */
export declare const BASELINE_DIR = "design-baselines";
/** No JSON file read by the checks is larger than this. */
export declare const MAX_JSON_BYTES = 2000000;
export declare const sha256: (data: string | Buffer) => string;
export declare function assertName(name: string): string;
/** Read a JSON file with a size limit. The text is data: nothing in it is run. */
export declare function readJson(path: string, what: string): Promise<unknown>;
export interface Manifest {
    version: number;
    kind: "lock" | "style";
    name: string;
    /** Counts up with each approval. */
    revision: number;
    /** Digest of the manifest it replaced. */
    previous: string | null;
    [key: string]: unknown;
}
/** The approved manifest and its digest, or undefined when nothing is approved under this name. */
export declare function readApproved(baseDir: string, name: string): Promise<{
    manifest: Manifest;
    digest: string;
    dir: string;
} | undefined>;
/** Names of everything approved in this project. */
export declare function approvedNames(baseDir: string): Promise<string[]>;
/** Put a proposal in the report folder. It has no effect until the owner approves it. */
export declare function propose(baseDir: string, outDir: string, m: Omit<Manifest, "revision" | "previous">, files: ReadonlyMap<string, Buffer>): Promise<{
    dir: string;
    replaces: number;
}>;
/**
 * Make a proposal the approved baseline. Refused when another approval happened since the proposal was
 * made. Only the CLI calls this, for the owner.
 */
export declare function approve(baseDir: string, outDir: string, name: string): Promise<Manifest>;
