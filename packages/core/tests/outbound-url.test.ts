import { describe, expect, it } from "vitest";
import { checkOutboundUrl, isPrivateAddress, parseOutboundUrl } from "../src/outbound-url.ts";

const PUBLIC = ["93.184.216.34"];
const SSRF = expect.stringContaining("内网");

describe("parseOutboundUrl", () => {
  it.each(["ftp://example.com", "file:///etc/passwd", "gopher://x", "javascript:alert(1)"])("非 http(s) 协议拒绝：%s", (u) => {
    expect(parseOutboundUrl(u)).toMatchObject({ ok: false, error: expect.stringContaining("http") });
  });

  it.each(["http://", "not a url"])("格式错误拒绝：%s", (u) => {
    expect(parseOutboundUrl(u).ok).toBe(false);
  });

  it("合法地址返回小写主机名", () => {
    expect(parseOutboundUrl("https://Example.COM:8443/x?y=1")).toEqual({ ok: true, host: "example.com" });
  });
});

describe("isPrivateAddress", () => {
  it.each(["10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "127.0.0.1", "169.254.169.254", "0.0.0.0", "::1", "::", "fc00::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:127.0.0.1"])("私网 / 回环 / 链路本地 / 元数据 / 映射地址：%s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "172.32.0.1", "1.1.1.1", "2606:4700::1111", "::ffff:8.8.8.8", "not-an-ip"])("公网或非 IP：%s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("checkOutboundUrl", () => {
  it.each(["http://localhost:3000", "http://api.localhost", "http://printer.local", "http://db.internal", "http://localhost.:3000", "http://db.internal."])("黑名单主机名拒绝：%s", (u) => {
    expect(checkOutboundUrl(u, { resolved: [] })).toMatchObject({ ok: false, error: SSRF });
  });
  it("IP 字面量直接检查，不看解析结果", () => {
    expect(checkOutboundUrl("http://10.0.0.5/cb", { resolved: PUBLIC })).toMatchObject({ ok: false, error: SSRF });
    expect(checkOutboundUrl("http://[::1]/", { resolved: PUBLIC })).toMatchObject({ ok: false, error: SSRF });
    expect(checkOutboundUrl("http://8.8.8.8/", { resolved: [] })).toEqual({ ok: true, host: "8.8.8.8" });
  });

  it("域名解析到任一私网地址即拒绝", () => {
    expect(checkOutboundUrl("http://evil.example.com", { resolved: ["93.184.216.34", "127.0.0.1"] })).toMatchObject({ ok: false, error: SSRF });
  });

  it("解析结果全部公网通过；解析为空报错", () => {
    expect(checkOutboundUrl("http://api.example.com/x", { resolved: PUBLIC })).toEqual({ ok: true, host: "api.example.com" });
    expect(checkOutboundUrl("http://api.example.com", { resolved: [] })).toMatchObject({ ok: false, error: expect.stringContaining("解析") });
  });

  it("放行名单按主机名跳过黑名单与 IP 检查（大小写不敏感），协议检查照常", () => {
    expect(checkOutboundUrl("http://Example-MCP:8080/mcp", { resolved: ["10.1.2.3"], allowHosts: ["example-mcp"] })).toEqual({ ok: true, host: "example-mcp" });
    expect(checkOutboundUrl("http://localhost/x", { resolved: [], allowHosts: ["localhost"] })).toEqual({ ok: true, host: "localhost" });
    expect(checkOutboundUrl("ftp://example-mcp/x", { resolved: [], allowHosts: ["example-mcp"] }).ok).toBe(false);
    expect(checkOutboundUrl("http://localhost/x", { resolved: [], allowHosts: ["example-mcp"] }).ok).toBe(false);
  });
});
