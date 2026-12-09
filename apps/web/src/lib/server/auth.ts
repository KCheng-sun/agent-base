import { createHash, randomBytes } from "node:crypto";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { auth_sessions, users } from "@agent-base/db/schema";
import { db } from "./db";
import { SESSION_COOKIE } from "../session-constants";

const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

export type Role = "admin" | "member";
export type SafeUser = { id: string; email: string; role: Role; name: string };

export const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(200),
  name: z.string().max(100).optional(),
});

export function toSafeUser(u: typeof users.$inferSelect): SafeUser {
  return { id: u.id, email: u.email, role: u.role as Role, name: u.name };
}

export const hashPassword = (pw: string) => argonHash(pw);
export const verifyPassword = (hash: string, pw: string) => argonVerify(hash, pw);

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export async function createUser(input: z.infer<typeof credentialsSchema>, role: Role): Promise<SafeUser> {
  const [row] = await db
    .insert(users)
    .values({ email: input.email, password_hash: await hashPassword(input.password), role, name: input.name ?? "" })
    .returning();
  return toSafeUser(row!);
}

export async function userCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(users);
  return Number(row?.n ?? 0);
}

export async function findUserByEmail(email: string): Promise<typeof users.$inferSelect | undefined> {
  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return row;
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(auth_sessions).values({ id: sha256(token), user_id: userId, expires_at: expiresAt });
  return { token, expiresAt };
}

export function readCookie(req: Request, name: string): string | null {
  return readCookieHeader(req.headers.get("cookie") ?? "", name);
}

export function readCookieHeader(header: string, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export async function getSessionUser(req: Request): Promise<SafeUser | null> {
  return getSessionUserByCookieHeader(req.headers.get("cookie") ?? "");
}

export async function getSessionUserByCookieHeader(cookieHeader: string): Promise<SafeUser | null> {
  const token = readCookieHeader(cookieHeader, SESSION_COOKIE);
  if (!token) return null;
  const [row] = await db
    .select({ user: users, expires_at: auth_sessions.expires_at })
    .from(auth_sessions)
    .innerJoin(users, eq(users.id, auth_sessions.user_id))
    .where(eq(auth_sessions.id, sha256(token)))
    .limit(1);
  if (!row) return null;
  if (row.expires_at < new Date()) {
    await db.delete(auth_sessions).where(eq(auth_sessions.id, sha256(token)));
    return null;
  }
  return toSafeUser(row.user);
}

export async function destroySession(req: Request): Promise<void> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return;
  await db.delete(auth_sessions).where(eq(auth_sessions.id, sha256(token)));
}

/** 内部接口的 admin 守卫：返回用户，或一个可直接返回的 401 / 403 响应。 */
export async function requireAdmin(req: Request): Promise<SafeUser | Response> {
  const user = await getSessionUser(req);
  if (!user) return Response.json({ error: "未登录" }, { status: 401 });
  if (user.role !== "admin") return Response.json({ error: "需要管理员权限" }, { status: 403 });
  return user;
}

/** skills 等共享库：任何登录用户可读写。 */
export async function requireUser(req: Request): Promise<SafeUser | Response> {
  const user = await getSessionUser(req);
  if (!user) return Response.json({ error: "未登录" }, { status: 401 });
  return user;
}

export const isResponse = (v: unknown): v is Response => v instanceof Response;

function cookieBase(): string[] {
  const parts = ["Path=/", "HttpOnly", "SameSite=Lax"];
  // 反向代理终止 TLS 时由部署者显式开启
  if (process.env.COOKIE_SECURE === "true") parts.push("Secure");
  return parts;
}

export function sessionCookie(token: string): string {
  return [`${SESSION_COOKIE}=${token}`, ...cookieBase(), `Max-Age=${SESSION_TTL_MS / 1000}`].join("; ");
}

export function clearSessionCookie(): string {
  return [`${SESSION_COOKIE}=`, ...cookieBase(), "Max-Age=0"].join("; ");
}

/** 登录成功：建会话并把 cookie 放进响应头。 */
export async function respondWithSession(user: SafeUser): Promise<Response> {
  const { token } = await createSession(user.id);
  return Response.json({ user }, { headers: { "set-cookie": sessionCookie(token) } });
}
