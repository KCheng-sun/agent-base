import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { assertOutboundUrl, type Lookup } from "../src/lib/server/outbound";

const PUBLIC = ["93.184.216.34"];
const SSRF = expect.stringContaining("内网");
const lookup = (ips: string[]): Lookup => async () => ips;
const failLookup: Lookup = async () => {
  throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
};

const savedAllowlist = process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS;
// setup.ts 为其它单测放行了 localhost / 127.0.0.1；这里逐用例从空名单开始，结束后恢复
beforeEach(() => {
  process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS = "";
});
afterAll(() => {
  if (savedAllowlist === undefined) delete process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS;
  else process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS = savedAllowlist;
});

describe("assertOutboundUrl", () => {
  it("内网 / 回环 IP 字面量被拒", async () => {
    expect(await assertOutboundUrl("http://10.0.0.5/callback", { lookup: lookup(PUBLIC) })).toMatchObject({ ok: false, error: SSRF });
    expect(await assertOutboundUrl("http://127.0.0.1:8080/", { lookup: lookup(PUBLIC) })).toMatchObject({ ok: false, error: SSRF });
  });

  it("localhost / .local / .internal 与非 http(s) 被拒，不发解析", async () => {
    let called = 0;
    const spy: Lookup = async () => {
      called++;
      return PUBLIC;
    };
    for (const u of ["http://localhost:3000/x", "http://db.internal", "http://printer.local", "ftp://example.com"]) {
      expect((await assertOutboundUrl(u, { lookup: spy })).ok).toBe(false);
    }
    expect(called).toBe(0);
  });

  it("域名解析到私网地址即拒绝", async () => {
    expect(await assertOutboundUrl("https://hooks.example.com/x", { lookup: lookup(["93.184.216.34", "127.0.0.1"]) })).toMatchObject({ ok: false, error: SSRF });
  });

  it("解析失败或无结果时报错", async () => {
    expect(await assertOutboundUrl("https://nope.example.com", { lookup: lookup([]) })).toMatchObject({ ok: false, error: expect.stringContaining("解析") });
    expect(await assertOutboundUrl("https://nope.example.com", { lookup: failLookup })).toMatchObject({ ok: false, error: expect.stringContaining("解析") });
  });

  it("公网地址通过并返回主机名", async () => {
    expect(await assertOutboundUrl("https://api.example.com:8443/v1", { lookup: lookup(PUBLIC) })).toEqual({ ok: true, host: "api.example.com" });
    expect(await assertOutboundUrl("http://8.8.8.8/", { lookup: lookup([]) })).toEqual({ ok: true, host: "8.8.8.8" });
  });

  it("OUTBOUND_ALLOW_PRIVATE_HOSTS 内的主机名跳过 IP 检查", async () => {
    process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS = "example-mcp, host.docker.internal";
    expect(await assertOutboundUrl("http://Example-MCP:8080/mcp", { lookup: lookup(["10.1.2.3"]) })).toEqual({ ok: true, host: "example-mcp" });
    expect(await assertOutboundUrl("http://other-internal/", { lookup: lookup(["10.1.2.3"]) })).toMatchObject({ ok: false, error: SSRF });
  });
});
