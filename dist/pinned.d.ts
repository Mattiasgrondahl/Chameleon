import type { HostResolver } from "./confine.js";
export interface PinnedRequest {
    method: string;
    headers: Record<string, string>;
    body?: Buffer;
    timeoutMs: number;
    /** Accept a certificate nobody signed, as local https servers have. */
    anyCertificate?: boolean;
}
export interface PinnedResponse {
    status: number;
    headers: Record<string, string>;
    body: Buffer;
}
/**
 * Fetches `url` itself when its host should be pinned, or returns null to leave the request to the
 * browser's usual path. Throws a PinnedRefusal when the name leads to a refused address.
 */
export type PinnedFetch = (url: URL, init: PinnedRequest) => Promise<PinnedResponse | null>;
export declare class PinnedRefusal extends Error {
    readonly host: string;
    constructor(host: string);
}
/**
 * A PinnedFetch for http(s). `pin(host)` says which hosts it fetches (the rest return null);
 * `refuse(address)` says which addresses a pinned host may not lead to. One private address among
 * the answers refuses the host, as the request could otherwise land on it. With `literals` it also
 * fetches from addresses written as such, which have nothing to look up.
 */
export declare function pinnedFetcher(pin: (host: string) => boolean, refuse: (address: string) => boolean, resolve?: HostResolver, literals?: boolean): PinnedFetch;
