import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/lib/server/db";
import { alert_events, alert_rules } from "@agent-base/db/schema";
import { mustCookie, post, resetDb } from "./setup";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { GET as listRulesRoute, POST as createRuleRoute } from "../src/app/api/alerts/route";
import { DELETE as deleteRuleRoute, PATCH as updateRuleRoute } from "../src/app/api/alerts/[id]/route";
import { POST as testNotifyRoute } from "../src/app/api/alerts/[id]/test/route";
import { GET as listEventsRoute } from "../src/app/api/alerts/events/route";

let cookie: string;

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(sql`truncate table alert_events, alert_rules restart identity cascade`);
});

const req = (method: string, url: string, body?: unknown, c: string = cookie) =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json", cookie: c },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("alerts API（Task 3.2）", () => {
  it("创建、列表、编辑、启停、删除告警规则；非法阈值返回 400", async () => {
    const base = {
      name: "坏规则",
      agentId: null,
      windowMinutes: 60,
      metric: "error_rate",
      threshold: 1.5,
      webhookKind: "slack",
      webhookUrl: "https://hooks.slack.com/services/a/b/c",
      enabled: true,
    };
    // 非法阈值：error_rate > 1
    const bad = await createRuleRoute(req("POST", "http://test/api/alerts", base));
    expect(bad.status).toBe(400);

    // 正常创建
    const created = await createRuleRoute(
      req("POST", "http://test/api/alerts", { ...base, name: "错误率告警", threshold: 0.2 }),
    );
    expect(created.status).toBe(201);
    const rule = ((await created.json()) as { rule: { id: string; enabled: boolean; name: string } }).rule;
    expect(rule.enabled).toBe(true);

    // 列表返回
    const listRes = await listRulesRoute(req("GET", "http://test/api/alerts"));
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as { rules: Array<{ id: string }> };
    expect(list.rules.map((x) => x.id)).toContain(rule.id);

    // 停用 + 修改阈值
    const updRes = await updateRuleRoute(req("PATCH", `http://test/api/alerts/${rule.id}`, { enabled: false, threshold: 0.3 }), {
      params: Promise.resolve({ id: rule.id }),
    });
    expect(updRes.status).toBe(200);
    const upd = (await updRes.json()) as { rule: { enabled: boolean; threshold: number } };
    expect(upd.rule.enabled).toBe(false);
    expect(upd.rule.threshold).toBeCloseTo(0.3, 5);

    // 写入一条事件并查最近触发事件列表
    await db.insert(alert_events).values({
      rule_id: rule.id,
      metric_value: 0.35,
      threshold: 0.2,
      window_minutes: 60,
      notified: true,
    });
    const evRes = await listEventsRoute(req("GET", "http://test/api/alerts/events"));
    expect(evRes.status).toBe(200);
    const events = (await evRes.json()) as { events: Array<{ ruleName: string; metric: string; metricValue: number }> };
    expect(events.events).toHaveLength(1);
    expect(events.events[0]!.ruleName).toBe("错误率告警");
    expect(events.events[0]!.metricValue).toBeCloseTo(0.35, 5);

    // 删除规则
    const delRes = await deleteRuleRoute(req("DELETE", `http://test/api/alerts/${rule.id}`), {
      params: Promise.resolve({ id: rule.id }),
    });
    expect(delRes.status).toBe(204);
    const remaining = await db.select().from(alert_rules);
    expect(remaining).toHaveLength(0);
  });

  it("发送测试通知：2xx 返回 200，500 返回 502 并附失败原因", async () => {
    const created = await createRuleRoute(
      req("POST", "http://test/api/alerts", {
        name: "测试通知规则",
        agentId: null,
        windowMinutes: 30,
        metric: "p95_latency",
        threshold: 2000,
        webhookKind: "dingtalk",
        webhookUrl: "http://localhost/test",
        enabled: true,
      }),
    );
    const rule = ((await created.json()) as { rule: { id: string } }).rule;

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const okRes = await testNotifyRoute(req("POST", `http://test/api/alerts/${rule.id}/test`, {}), {
      params: Promise.resolve({ id: rule.id }),
    });
    expect(okRes.status).toBe(200);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("server err", { status: 500 }));
    const failRes = await testNotifyRoute(req("POST", `http://test/api/alerts/${rule.id}/test`, {}), {
      params: Promise.resolve({ id: rule.id }),
    });
    expect(failRes.status).toBe(502);
    const body = (await failRes.json()) as { error: string };
    expect(body.error).toContain("500");
    vi.restoreAllMocks();
  });

  it("webhookUrl 指向内网：创建 / 编辑被拒（400），规则不保存", async () => {
    const base = {
      name: "内网 webhook",
      agentId: null,
      windowMinutes: 60,
      metric: "error_rate",
      threshold: 0.2,
      webhookKind: "slack",
      webhookUrl: "http://10.0.0.5/hook",
      enabled: true,
    };
    const bad = await createRuleRoute(req("POST", "http://test/api/alerts", base));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("内网");
    expect(await db.select().from(alert_rules)).toHaveLength(0);

    const ok = await createRuleRoute(req("POST", "http://test/api/alerts", { ...base, webhookUrl: "https://hooks.slack.com/x" }));
    const rule = ((await ok.json()) as { rule: { id: string } }).rule;
    const patch = await updateRuleRoute(req("PATCH", `http://test/api/alerts/${rule.id}`, { webhookUrl: "http://169.254.169.254/hook" }), { params: Promise.resolve({ id: rule.id }) });
    expect(patch.status).toBe(400);
    const [row] = await db.select().from(alert_rules).where(eq(alert_rules.id, rule.id));
    expect(row!.webhook_url).toBe("https://hooks.slack.com/x");
  });
});
