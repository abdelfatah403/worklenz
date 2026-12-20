jest.unmock("../shared/validation-helpers");
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/storage", () => ({
  __esModule: true,
  getRootDir: () => "root",
  getPublicUrl: (key: string) => `https://files/${key}`,
  uploadBuffer: jest.fn(),
}));

import { createHash } from "crypto";
import dns from "dns";
import http from "http";
import db from "../config/db";
import { LinkPreviewService } from "../services/link-preview/link-preview.service";
import { decodePage, readPageMeta } from "../services/link-preview/page-meta";
import { fetchPublic, isPublicAddress, parsePublicUrl } from "../services/link-preview/public-http";
import { createQueryResult } from "./utils/db-mock";

const query = db.query as jest.Mock;
const options = () => ({ accept: "*/*", isWanted: () => true, maxBytes: 1000, signal: AbortSignal.timeout(2000) });

describe("which addresses a preview may read", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.18.0.2", "192.168.1.111", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "nonsense",
  ])("not %s", address => expect(isPublicAddress(address)).toBe(false));

  it.each(["8.8.8.8", "142.251.150.4", "2a00:1450:4006:80e::200e"])("but %s", address =>
    expect(isPublicAddress(address)).toBe(true)
  );

  it.each([
    "http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://db/",
    "http://169.254.169.254/latest/meta-data", "https://example.com:5432/", "https://user:pass@example.com/",
    "file:///etc/passwd", "ftp://example.com/", "javascript:alert(1)", "", null,
  ])("refuses the link %s", url => expect(parsePublicUrl(url)).toBeNull());

  it("refuses a public name that points to a private address, when connecting", async () => {
    const lookup = jest.spyOn(dns, "lookup").mockImplementation(((_host: string, _options: unknown, callback: any) =>
      callback(null, [{ address: "127.0.0.1", family: 4 }])) as any);
    await expect(fetchPublic("http://rebind.example.com/", options())).rejects.toThrow("not public");
    lookup.mockRestore();
  });

  it("refuses a redirect to a private address", async () => {
    const server = http.createServer((_req, res) => res.writeHead(302, { location: "http://127.0.0.1/secret" }).end());
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as { port: number };
    const real = http.request;
    const spy = jest.spyOn(http, "request").mockImplementation(((_url: unknown, opts: any, callback: any) =>
      real({ ...opts, lookup: undefined, host: "127.0.0.1", port }, callback)) as any);
    await expect(fetchPublic("http://example.com/", options())).resolves.toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    server.close();
  });
});

describe("what a page says about itself", () => {
  it("reads Open Graph tags, in any order and quoting", () => {
    const html = `<head><title>Plain</title>
      <meta content='A &amp; B &#8211; "x > y"' property="og:title">
      <meta name=description content="Plain text"><meta property="og:description" content="Rich   text">
      <meta property="og:site_name" content="Site"><meta property="og:image" content="/img/a.png?x=1&amp;y=2"></head>`;
    expect(readPageMeta(html, "https://example.com/page/1")).toEqual({
      title: 'A & B – "x > y"',
      description: "Rich text",
      siteName: "Site",
      imageUrl: "https://example.com/img/a.png?x=1&y=2",
    });
  });

  it("falls back to the plain title and description", () => {
    const meta = readPageMeta('<title>مرحبا</title><meta name="description" content="وصف">', "https://example.com/");
    expect(meta).toEqual({ title: "مرحبا", description: "وصف", siteName: null, imageUrl: null });
  });

  it("reads pages that are not UTF-8", () => {
    const arabic = Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]);
    expect(decodePage(arabic, "text/html; charset=windows-1256")).toBe("مرحبا");
    const named = Buffer.concat([Buffer.from('<meta charset="windows-1256">'), arabic]);
    expect(decodePage(named, "text/html")).toContain("مرحبا");
  });

  it.each([
    ["tags without an end", '<meta content="'.repeat(100_000)],
    ["long tags of letters", `<meta ${"a".repeat(2_900)}>`.repeat(500)],
    ["long tags of spaces", `<meta a${" ".repeat(2_900)}>`.repeat(500)],
  ])("stays quick on a page made to be slow to read: %s", (_name, html) => {
    const started = Date.now();
    readPageMeta(html, "https://example.com/");
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("LinkPreviewService", () => {
  const hash = (url: string) => createHash("sha256").update(url).digest("hex");
  beforeEach(() => query.mockReset());

  it("does not touch the network or the database for a link it may not read", async () => {
    await expect(LinkPreviewService.get("http://localhost:3000/")).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("answers from what was read before", async () => {
    query.mockResolvedValue(createQueryResult([{ url: "https://www.example.com/a", title: "T", is_found: true, image_key: "k.webp" }]));
    await expect(LinkPreviewService.get("https://www.example.com/a#part")).resolves.toMatchObject({
      title: "T", site_name: "example.com", image_url: "https://files/k.webp",
    });
    expect(query.mock.calls[0][1]).toEqual([hash("https://www.example.com/a")]);
  });

  it("puts known previews on messages, and none where they are hidden or deleted", async () => {
    query.mockResolvedValue(createQueryResult([
      { url_hash: hash("https://a.com/"), url: "https://a.com/", title: "A", is_found: true },
      { url_hash: hash("https://b.com/"), url: "https://b.com/", is_found: false },
    ]));
    const messages = await LinkPreviewService.attach([
      { content: "see https://a.com/ and https://b.com/" },
      { content: "https://b.com/" },
      { content: "https://new.com/" },
      { content: "https://a.com/", hide_link_preview: true },
      { content: "https://a.com/", is_deleted: true },
      { content: "no link" },
    ]);
    expect(messages.map(message => ("link_preview" in message ? message.link_preview?.title ?? null : "ask"))).toEqual(
      ["A", null, "ask", null, null, null]
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
});
