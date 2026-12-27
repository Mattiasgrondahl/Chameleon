// Fetch a resource with the address check done at connection time (DNS pinning).
//
// Playwright's route.fetch() resolves the host name itself, so a check made before it (look up the
// name, refuse private addresses) can be beaten by a DNS server that answers differently the second
// time (DNS rebinding). Here the check runs inside the socket's own lookup: the address that is
// checked is the address the socket connects to. There is no second lookup to win.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, Agent as HttpAgent, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest, Agent as HttpsAgent } from "node:https";
import { isIP } from "node:net";
import { brotliDecompress, gunzip, inflate, inflateRaw } from "node:zlib";
import { promisify } from "node:util";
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

export class PinnedRefusal extends Error {
  readonly host: string;
  constructor(host: string) {
    super(`Blocked ${host}: it resolves to a private-network or link-local address`);
    this.host = host;
  }
}

const systemResolver: HostResolver = (host) =>
  new Promise((resolve, reject) => dnsLookup(host, { all: true }, (err, list: LookupAddress[]) => (err ? reject(err) : resolve(list.map((a) => a.address)))));

/** Request headers the tool sets itself, or that belong to one connection only. */
const DROP_REQUEST = new Set(["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer", "content-length", "accept-encoding"]);
/** Response headers that no longer describe the body once it is decoded here. */
const DROP_RESPONSE = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]);
/** A page resource larger than this is refused rather than held in memory. */
const MAX_BODY = 64 * 1024 * 1024;

/** A small packed answer can unpack to gigabytes, so unpacking stops at the same size. */
const LIMIT = { maxOutputLength: MAX_BODY };
const tooLarge = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE";

const decoders: Record<string, (b: Buffer) => Promise<Buffer>> = {
  gzip: (b) => promisify(gunzip)(b, LIMIT),
  "x-gzip": (b) => promisify(gunzip)(b, LIMIT),
  br: (b) => promisify(brotliDecompress)(b, LIMIT),
  // Some servers send raw deflate under this name: try the zlib wrapper first.
  deflate: (b) =>
    promisify(inflate)(b, LIMIT).catch((err: unknown) => {
      if (tooLarge(err)) throw err;
      return promisify(inflateRaw)(b, LIMIT);
    }),
};

function flatHeaders(h: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined || DROP_RESPONSE.has(k)) continue;
    out[k] = Array.isArray(v) ? v.join(k === "set-cookie" ? "\n" : ", ") : v;
  }
  return out;
}

/**
 * A PinnedFetch for http(s). `pin(host)` says which hosts it fetches (the rest return null);
 * `refuse(address)` says which addresses a pinned host may not lead to. One private address among
 * the answers refuses the host, as the request could otherwise land on it. With `literals` it also
 * fetches from addresses written as such, which have nothing to look up.
 */
export function pinnedFetcher(pin: (host: string) => boolean, refuse: (address: string) => boolean, resolve: HostResolver = systemResolver, literals = false): PinnedFetch {
  // A fresh connection per request: a kept-alive socket would skip the lookup.
  const agents = { http: new HttpAgent({ keepAlive: false }), https: new HttpsAgent({ keepAlive: false }) };
  return async (url, init) => {
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if ((isIP(host) && !literals) || !pin(host)) return null;

    // Node calls lookup with { all: true } when it tries several addresses (autoSelectFamily).
    const lookup = (name: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) => {
      resolve(name).then(
        (addresses) => {
          if (addresses.length === 0) return cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND" }));
          if (addresses.some(refuse)) return cb(new PinnedRefusal(url.host));
          const list = addresses.map((address) => ({ address, family: isIP(address) === 6 ? 6 : 4 }));
          return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
        },
        (err: unknown) => cb(err),
      );
    };

    const headers: Record<string, string> = { "accept-encoding": "gzip, deflate, br" };
    for (const [k, v] of Object.entries(init.headers)) if (!k.startsWith(":") && !DROP_REQUEST.has(k.toLowerCase())) headers[k] = v;
    if (init.body && init.body.length) headers["content-length"] = String(init.body.length);

    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const res = await new Promise<IncomingMessage>((resolveRes, reject) => {
      const req = send(url, { method: init.method, headers, lookup: lookup as never, agent: url.protocol === "https:" ? agents.https : agents.http, ...(init.anyCertificate ? { rejectUnauthorized: false } : {}) });
      const timer = setTimeout(() => req.destroy(new Error(`Timeout ${init.timeoutMs}ms exceeded`)), init.timeoutMs);
      req.on("response", (r) => {
        clearTimeout(timer);
        resolveRes(r);
      });
      req.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      req.end(init.body && init.body.length ? init.body : undefined);
    });

    const chunks: Buffer[] = [];
    let size = 0;
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(() => res.destroy(new Error(`Timeout ${init.timeoutMs}ms exceeded`)), init.timeoutMs);
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) res.destroy(new Error(`Response from ${url.host} is larger than ${MAX_BODY} bytes`));
        else chunks.push(c);
      });
      res.on("end", () => {
        clearTimeout(timer);
        done();
      });
      res.on("error", (err) => {
        clearTimeout(timer);
        fail(err);
      });
    });
    let body: Buffer = Buffer.concat(chunks);
    const encoding = String(res.headers["content-encoding"] ?? "").trim().toLowerCase();
    if (body.length && encoding && encoding !== "identity") {
      const decode = decoders[encoding];
      if (!decode) throw new Error(`Unsupported content-encoding "${encoding}" from ${url.host}`);
      body = await decode(body).catch((err: unknown) => {
        throw tooLarge(err) ? new Error(`Response from ${url.host} unpacks to more than ${MAX_BODY} bytes`) : err;
      });
    }
    return { status: res.statusCode ?? 502, headers: flatHeaders(res.headers), body };
  };
}
