export interface SuggestedViewport {
    width: number;
    height: number;
    fullPage: boolean;
}
export interface ImageCandidate {
    path: string;
    relPath: string;
    width: number;
    height: number;
    likelyRetina: boolean;
    suggestedViewport: SuggestedViewport;
    score: number;
}
/** Suggest a viewport from pixel size: undo likely retina scale, full page when the image is tall. */
export declare function suggestViewport(width: number, height: number): {
    likelyRetina: boolean;
    suggestedViewport: SuggestedViewport;
};
/**
 * Find up to 8 images in baseDir that look like design references, best first.
 * When `info` is given, info.truncated is set to true if a search limit was hit (too many
 * folder entries or image files) or more than 8 images qualified, so an empty or short list is not
 * proof there is no design. info.found is how many qualified.
 */
export declare function findImages(baseDir: string, info?: {
    truncated?: boolean;
    found?: number;
}): Promise<ImageCandidate[]>;
export type Confidence = "high" | "medium" | "low";
export interface ServerCandidate {
    kind: "http" | "file";
    url: string;
    port?: number;
    running: boolean;
    status?: number;
    title?: string;
    framework?: string;
    source: string;
    confidence: Confidence;
    /** What to know before opening it (https, or no answer yet). */
    note?: string;
}
export interface FindServersResult {
    servers: ServerCandidate[];
    /** Set when nothing is running and package.json has a dev/start script. */
    startCommand?: string;
}
export interface FindServersOptions {
    probeTimeoutMs?: number;
    /** Extra ports to try (tests, callers that know better). */
    extraPorts?: number[];
}
/** Guess where the project's dev server lives and check which guesses actually answer. */
export declare function findServers(baseDir: string, opts?: FindServersOptions): Promise<FindServersResult>;
