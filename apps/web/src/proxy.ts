import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/session-constants";

// 不依赖数据库的轻量拦截：只看 cookie 是否存在；会话有效性与角色由各接口用 getSessionUser / requireAdmin 校验
const PUBLIC_PATHS = new Set(["/login", "/api/auth/login", "/api/auth/setup"]);

export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isPublic =
    PUBLIC_PATHS.has(pathname) ||
    pathname.startsWith("/v1/") || // 外部接口用 Agent API key 鉴权，不依赖会话
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/icon.svg"; // 品牌图同时是 favicon，登录页也要用
  if (isPublic) return NextResponse.next();
  if (req.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();

  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
