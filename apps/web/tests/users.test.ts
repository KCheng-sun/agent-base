import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { DELETE as deleteUser } from "../src/app/api/users/[id]/route";
import { GET as listUsers, POST as createUser } from "../src/app/api/users/route";
import { get, mustCookie, post, resetDb } from "./setup";

async function bootstrap() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  expect((await createUser(post({ email: "m@example.com", password: "member-password" }, admin))).status).toBe(200);
  const member = mustCookie(await login(post({ email: "m@example.com", password: "member-password" })));
  return { admin, member };
}

describe("users (admin only)", () => {
  beforeAll(resetDb);
  beforeEach(resetDb);

  it("未登录创建用户返回 401", async () => {
    await setup(post({ email: "admin@example.com", password: "admin-password" }));
    expect((await createUser(post({ email: "x@example.com", password: "member-password" }, null))).status).toBe(401);
  });

  it("member 创建用户与列出用户都返回 403", async () => {
    const { member } = await bootstrap();
    expect((await createUser(post({ email: "x@example.com", password: "member-password" }, member))).status).toBe(403);
    expect((await listUsers(get("/api/users", member))).status).toBe(403);
  });

  it("admin 创建 member 用户并可列出、可删除", async () => {
    const { admin } = await bootstrap();
    const created = await createUser(post({ email: "y@example.com", password: "member-password" }, admin));
    expect(created.status).toBe(200);
    const body = (await created.json()) as { user: { email: string; role: string } };
    expect(body.user).toMatchObject({ email: "y@example.com", role: "member" });

    const list = await listUsers(get("/api/users", admin));
    const users = (await list.json()) as { users: Array<{ id: string; email: string }> };
    expect(users.users.map((u) => u.email).sort()).toEqual(["admin@example.com", "m@example.com", "y@example.com"]);

    const target = users.users.find((u) => u.email === "y@example.com")!.id;
    const del = await deleteUser(new Request(`http://localhost/api/users/${target}`, { method: "DELETE", headers: { cookie: admin } }), {
      params: Promise.resolve({ id: target }),
    });
    expect(del.status).toBe(200);
    expect((await login(post({ email: "y@example.com", password: "member-password" }))).status).toBe(401);
  });
});
