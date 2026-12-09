import { Pool } from "pg";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as me } from "../src/app/api/auth/me/route";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as logout } from "../src/app/api/auth/logout/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { cookieOf, get, mustCookie, post, resetDb } from "./setup";

const EMAIL = "admin@example.com";
const PASSWORD = "correct-horse-battery";

describe("auth", () => {
  beforeAll(resetDb);
  beforeEach(resetDb);

  it("无用户时可创建首个 admin，并设置会话 cookie", async () => {
    const res = await setup(post({ email: EMAIL, password: PASSWORD }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { email: string; role: string } };
    expect(body.user).toMatchObject({ email: EMAIL, role: "admin" });
    expect(res.headers.get("set-cookie")).toMatch(/agent_session=.+HttpOnly/i);

    const who = await me(get("/api/auth/me", cookieOf(res)));
    expect(who.status).toBe(200);
  });

  it("密码不以明文存储", async () => {
    await setup(post({ email: EMAIL, password: PASSWORD }));
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const { rows } = await pool.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = $1", [EMAIL]);
    await pool.end();
    expect(rows[0]!.password_hash).not.toContain(PASSWORD);
    expect(rows[0]!.password_hash).toMatch(/^\$argon2/);
  });

  it("已有用户后不能再走首个管理员入口", async () => {
    expect((await setup(post({ email: EMAIL, password: PASSWORD }))).status).toBe(200);
    const again = await setup(post({ email: "b@example.com", password: PASSWORD }));
    expect(again.status).toBe(403);
  });

  it("正确凭证登录成功", async () => {
    await setup(post({ email: EMAIL, password: PASSWORD }));
    const res = await login(post({ email: EMAIL, password: PASSWORD }));
    expect(res.status).toBe(200);
    const who = await me(get("/api/auth/me", cookieOf(res)));
    expect(((await who.json()) as { user: { email: string } }).user.email).toBe(EMAIL);
  });

  it("错误密码与未知邮箱给出同一提示", async () => {
    await setup(post({ email: EMAIL, password: PASSWORD }));
    const wrongPw = await login(post({ email: EMAIL, password: "nope" }));
    expect(wrongPw.status).toBe(401);
    expect(((await wrongPw.json()) as { error: string }).error).toBe("邮箱或密码错误");

    const unknown = await login(post({ email: "nobody@example.com", password: PASSWORD }));
    expect(unknown.status).toBe(401);
    expect(((await unknown.json()) as { error: string }).error).toBe("邮箱或密码错误");
  });

  it("登出后会话失效", async () => {
    const cookie = mustCookie(await setup(post({ email: EMAIL, password: PASSWORD })));
    expect((await logout(get("/api/auth/me", cookie))).status).toBe(200);
    expect((await me(get("/api/auth/me", cookie))).status).toBe(401);
  });

  it("未登录访问 me 返回 401", async () => {
    expect((await me(get("/api/auth/me", null))).status).toBe(401);
  });
});
