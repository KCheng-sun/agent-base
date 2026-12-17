import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import proxy from "../src/proxy";

const req = (pathname: string, cookie?: string) =>
  new NextRequest(`http://localhost${pathname}`, { headers: cookie ? { cookie } : {} });

const SESSION = "agent_session=whatever";

describe("proxy", () => {
  it("未登录访问页面重定向到 /login", () => {
    const res = proxy(req("/agents"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toMatch(/\/login/);
  });

  it("未登录访问内部接口返回 401", () => {
    const res = proxy(req("/api/agents"));
    expect(res.status).toBe(401);
  });

  it("登录页与登录接口对未登录开放", () => {
    expect(proxy(req("/login")).status).toBe(200);
    expect(proxy(req("/api/auth/login", SESSION)).status).toBe(200);
  });

  it("品牌图 /icon.svg 对未登录开放（登录页也用它，不能被重定向成 HTML）", () => {
    expect(proxy(req("/icon.svg")).status).toBe(200);
  });

  it("带会话 cookie 的请求放行", () => {
    expect(proxy(req("/agents", SESSION)).status).toBe(200);
    expect(proxy(req("/api/agents", SESSION)).status).toBe(200);
  });

  it("外部 /v1 由 API key 鉴权，proxy 不拦（无会话 cookie 也可用）", () => {
    expect(proxy(req("/v1/agents/x/runs")).status).toBe(200);
    expect(proxy(req("/v1/runs/x")).status).toBe(200);
    expect(proxy(req("/v1/runs/x/events")).status).toBe(200);
  });
});
