export interface Sample {
    /** Time it is shown at, in ms. */
    t: number;
    /** Place in the file, in bytes. */
    at: number;
    size: number;
    key: boolean;
}
export interface Track {
    /** As VideoDecoder names it. */
    codec: string;
    /** avcC, av1C: what the decoder needs before the first frame. Base64. */
    description?: string;
    width: number;
    height: number;
    /** In the order they are decoded. */
    samples: Sample[];
    /** The file ends in the middle of something: a part of it is missing. */
    cut?: boolean;
    /** The first time from which on a frame is known to be missing, in ms. */
    lostFrom?: number;
}
/** The frames lie on top of each other, so that a small file stands for an endless amount of them. */
export declare class Heaped extends Error {
}
export declare function tableOf(file: string, kind: "mp4" | "webm", stop?: () => void): Promise<Track | undefined>;
/**
 * Is this an MP4 or MOV without its index (moov)? A recording that was not finished, or whose end was never
 * copied, is like that, and no player opens it. Only true when every part of the file was walked over.
 */
export declare function lacksIndex(file: string): Promise<boolean>;
/**
 * The codec of the picture as the file names it ("apcn", "V_MPEGH/ISO/HEVC"), or "" when the file has no
 * picture. Undefined: nobody could tell. Only for telling the user why a file did not open.
 */
export declare function pictureCodec(file: string, kind: "mp4" | "webm"): Promise<string | undefined>;
/** Does the file end before a part whose length it states? For files whose table cannot be used. */
export declare function endsEarly(file: string, kind: "mp4" | "webm"): Promise<boolean>;
