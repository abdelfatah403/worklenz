import dns from "dns";
import http from "http";
import https from "https";
import net from "net";
import zlib from "zlib";

/**
 * Opens web addresses that users typed. The server sits inside a private network, so a request may
 * only ever go to a public address: the address is checked at the moment of connecting (a name can
 * change where it points between a check and the request), and again for every redirect.
 */

const MAX_REDIRECTS = 4;
const USER_AGENT = "Mozilla/5.0 (compatible; LinkPreviewBot/1.0)";

const blocked = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as [string, number][]) blocked.addSubnet(network, prefix, "ipv4");
// Of IPv6 only 2000::/3 is public; these parts of it lead to IPv4 addresses or nowhere.
for (const [network, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as [string, number][]) blocked.addSubnet(network, prefix, "ipv6");
const publicV6 = new net.BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");

export const isPublicAddress = (address: string): boolean => {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return publicV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
  return false;
};

/** An http(s) address on its usual port, without a user name in it; null for anything else. */
export const parsePublicUrl = (value: unknown, base?: string): URL | null => {
  if (typeof value !== "string" || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // The URL class leaves out the port when it is the usual one.
  if (url.port || url.username || url.password) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) ? !isPublicAddress(host) : !host.includes(".")) return null;
  return url;
};

/** The socket connects to exactly the addresses checked here. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 4);
    const found = addresses as dns.LookupAddress[];
    if (!found.length || found.some(({ address }) => !isPublicAddress(address))) {
      return callback(new Error("Address is not public"), "", 4);
    }
    if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, found);
    return callback(null, found[0].address, found[0].family);
  });
};

export interface IPublicResponse {
  /** Where the redirects ended. */
  url: string;
  contentType: string;
  body: Buffer;
}

interface IFetchOptions {
  accept: string;
  /** Whether an answer of this type is wanted; its body is not read otherwise. */
  isWanted: (contentType: string) => boolean;
  maxBytes: number;
  /** Past maxBytes: keep what came so far instead of failing. */
  canBeCut?: boolean;
  /** Stop reading early, once what was needed has come. */
  isEnough?: (chunk: Buffer) => boolean;
  signal: AbortSignal;
}

const DECODERS: Record<string, () => zlib.Gunzip | zlib.BrotliDecompress | zlib.Inflate> = {
  gzip: () => zlib.createGunzip(),
  "x-gzip": () => zlib.createGunzip(),
  deflate: () => zlib.createInflate(),
  br: () => zlib.createBrotliDecompress(),
};

const requestOnce = (url: URL, options: IFetchOptions): Promise<IPublicResponse | { location: string } | null> =>
  new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.request(url, {
      method: "GET",
      agent: false,
      lookup: publicLookup,
      signal: options.signal,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: options.accept,
        "Accept-Language": "en,*;q=0.5",
        "Accept-Encoding": "gzip, deflate, br",
      },
    }, response => {
      const status = response.statusCode ?? 0;
      const finish = (result: IPublicResponse | { location: string } | null) => {
        resolve(result);
        request.destroy();
      };
      if (status >= 300 && status < 400 && response.headers.location) {
        return finish({ location: response.headers.location });
      }
      const contentType = (response.headers["content-type"] || "").toLowerCase();
      if (status !== 200 || !options.isWanted(contentType)) return finish(null);

      const decoder = DECODERS[(response.headers["content-encoding"] || "").toLowerCase()]?.();
      const stream = decoder ? response.pipe(decoder) : response;
      const chunks: Buffer[] = [];
      let size = 0;
      const done = () => finish({ url: url.href, contentType, body: Buffer.concat(chunks) });
      stream.on("data", (chunk: Buffer) => {
        // Counted after unpacking, so a tiny file that unpacks to gigabytes is stopped too.
        size += chunk.length;
        if (size > options.maxBytes && !options.canBeCut) return finish(null);
        chunks.push(chunk);
        if (size > options.maxBytes || options.isEnough?.(chunk)) {
          stream.removeAllListeners("data");
          done();
        }
      });
      stream.on("end", done);
      stream.on("error", reject);
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end();
  });

/** Null when there is nothing of the wanted type there, or the address is not a public one. */
export const fetchPublic = async (address: string, options: IFetchOptions): Promise<IPublicResponse | null> => {
  let url = parsePublicUrl(address);
  for (let hop = 0; url && hop <= MAX_REDIRECTS; hop++) {
    const result = await requestOnce(url, options);
    if (!result || "body" in result) return result;
    url = parsePublicUrl(result.location, url.href);
  }
  return null;
};
