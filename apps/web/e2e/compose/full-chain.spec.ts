import { createDb, seedExampleData } from "@agent-base/db";
import { sql } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";

/** compose 栈的应用库（宿主机映射端口） */
const db = createDb(process.env.DATABASE_URL ?? "postgres://agent:agent@localhost:5432/agent_base");
/** 桩模型容器（宿主机映射端口，compose 网络 8080） */
const STUB_CONTROL = `http://localhost:${process.env.STUB_MODEL_PORT ?? "9102"}`;

/** 清空应用数据（保留 schema；compose 栈的 web/worker 同时在跑，truncate 即回到空库） */
async function wipeData() {
  for (const table of [
    "runs",
    "agent_versions",
    "agent_tools",
    "agent_skills",
    "agents",
    "tools",
    "tool_sources",
    "model_providers",
    "skills",
    "users",
    "auth_sessions",
  ]) {
    await db.execute(sql.raw(`truncate table ${table} restart identity cascade`));
  }
}

async function stubSetScript(responses: unknown[]): Promise<void> {
  const res = await fetch(`${STUB_CONTROL}/__script`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ responses }),
  });
  if (!res.ok) throw new Error(`设置桩脚本失败: ${res.status}`);
}

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

/** 消费 SSE 直到 pred 返回 true（事件级判断）或流结束。 */
async function consumeSse(runId: string, apiKey: string, pred: (e: SseEvent) => boolean, timeoutMs = 30_000): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://localhost:3000/v1/runs/${runId}/events`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = /^event: (.*)$/m.exec(chunk)?.[1];
        const raw = /^data: (.*)$/m.exec(chunk)?.[1];
        if (ev && raw) {
          const e = { event: ev, data: JSON.parse(raw) as Record<string, unknown> };
          events.push(e);
          if (pred(e)) return events;
        }
      }
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return events;
}

async function loginAs(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

test("全链路：管理员 → 供应商(桩) → 发布示例 → API 发起 → SSE 步骤与终态 → 详情时间线 → 敏感审批 → 批准 → 成功 → 指标", async ({ page, request }) => {
  // 0) 干净起点：清库 + 种子 + 桩脚本（第一次：发起 notify 敏感工具调用；第二次：总结文本）
  await wipeData();
  await seedExampleData(db, { exampleMcpUrl: "http://example-mcp:8080/mcp" });
  await stubSetScript([
    { status: 200, body: { id: "c1", object: "chat.completion", created: 0, model: "stub", choices: [{ index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "notify", arguments: '{"message":"全链路测试通知"}' } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } },
    { status: 200, body: { id: "c2", object: "chat.completion", created: 0, model: "stub", choices: [{ index: 0, message: { role: "assistant", content: "通知已发送，任务完成。" }, finish_reason: "stop" }], usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 } } },
  ]);

  // 1) 创建管理员并登录；种子智能体在列表
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  await loginAs(page);
  await expect(page.getByRole("link", { name: "示例智能体" })).toBeVisible({ timeout: 30_000 });

  // 2) 新建供应商指向桩模型（web 容器经 compose 网络访问 stub-model:8080）：列表页的「新建」在弹窗里
  await page.getByRole("link", { name: "模型供应商" }).click();
  await page.getByRole("button", { name: "新建供应商" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "新建供应商" });
  await dialog.getByLabel("名称").fill("stub");
  await expect(dialog.getByLabel("类型")).toHaveText("OpenAI 兼容");
  await dialog.getByLabel("Base URL").fill("http://stub-model:8080/v1");
  await dialog.getByLabel("API Key").fill("sk-full-chain");
  await dialog.getByLabel("模型 ID").fill("stub");
  await dialog.getByLabel("上下文窗口").fill("64000");
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "stub" })).toBeVisible({ timeout: 60_000 });

  // 3) 编辑示例智能体 → 选桩供应商与模型 → 发布 v1
  await page.getByRole("link", { name: "智能体" }).click();
  await page.getByRole("link", { name: "示例智能体" }).click();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/, { timeout: 60_000 });
  await page.getByLabel("供应商").click();
  await page.getByRole("option", { name: "stub" }).click();
  await expect(page.getByLabel("模型", { exact: true })).toHaveText("stub");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已保存" })).toBeVisible({ timeout: 60_000 });
  const agentId = /\/agents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
  await page.getByRole("link", { name: "返回列表" }).click();
  const card = page.getByRole("list", { name: "智能体列表" }).getByRole("listitem").filter({ has: page.getByRole("link", { name: "示例智能体" }) });
  await card.getByRole("button", { name: "发布", exact: true }).click();
  await expect(page.getByText("已发布「示例智能体」v1")).toBeVisible({ timeout: 60_000 });

  // 4) 签发 API key（卡片弹窗，签发后显示明文）
  await card.getByRole("button", { name: "API key", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "签发 API key" }).click();
  const keyText = (await page.getByRole("dialog").locator("code[data-api-key]").textContent({ timeout: 60_000 })) ?? "";
  const apiKey = keyText.trim();
  expect(apiKey).toMatch(/^ak_/);

  // 5) API 发起运行
  const startRes = await request.post(`/v1/agents/${agentId}/runs`, {
    headers: { authorization: `Bearer ${apiKey}` },
    data: { message: "请通知大家" },
  });
  expect(startRes.status()).toBe(201);
  const { run_id: runId } = (await startRes.json()) as { run_id: string };

  // 6) SSE：收到步骤事件，并停在 waiting_approval（敏感工具 notify 触发审批）
  const sse = await consumeSse(runId, apiKey, (e) => e.event === "status" && e.data["status"] === "waiting_approval");
  const stepTypes = sse.filter((e) => e.event === "step").map((e) => e.data["type"]);
  expect(stepTypes).toContain("model_call");
  expect(stepTypes).toContain("tool_call");
  expect(sse.at(-1)!.data["status"]).toBe("waiting_approval");

  // 7) 详情流程树 + 审批区（工具名与参数；待批准的工具节点标「等待批准」）
  await page.goto("/runs");
  await expect(page.getByRole("link", { name: "示例智能体" })).toBeVisible({ timeout: 60_000 });
  await page.goto(`/runs/${runId}`);
  const toolNode = page.locator('details[data-node-kind="tool"]');
  await expect(toolNode).toBeVisible({ timeout: 60_000 });
  await expect(toolNode.locator("summary")).toContainText("调用工具 notify");
  await expect(toolNode.locator("summary")).toContainText("等待批准");
  const approval = page.getByLabel("待批准操作");
  await expect(approval).toBeVisible();
  await expect(approval.getByText("notify")).toBeVisible();
  await expect(approval.getByText(/全链路测试通知/)).toBeVisible();

  // 8) 批准 → worker 恢复执行（原参数一次）→ 成功（详情页不自动轮询：刷新直到终态）
  await approval.getByRole("button", { name: "批准" }).click();
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("成功", { exact: true })).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 120_000 });
  // 限定到「概览」区：步骤折叠项的 JSON 里也可能含这句话，会触发严格模式（ui-patterns.md §7）
  await expect(page.getByRole("region", { name: "概览" })).toContainText("通知已发送，任务完成。");

  // 9) SSE 回放（已结束运行）：步骤 + 增量 + 终态
  const replay = await consumeSse(runId, apiKey, (e) => e.event === "status" && e.data["status"] === "succeeded");
  expect(replay.some((e) => e.event === "delta" && String(e.data["text"]).includes("通知已发送"))).toBe(true);
  expect(replay.at(-1)!.data["status"]).toBe("succeeded");

  // 10) 列表指标（mode=api 口径）：1 次成功 → 成功率 100%（指标卡片：标题与数值分属两层）
  await page.goto("/runs");
  await expect(page.locator("[data-slot=card]").filter({ hasText: "成功率" })).toContainText("100%", { timeout: 60_000 });
});
