import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDb } from "@agent-base/db";
import { startWorker } from "./worker-process";
import { resetDb } from "../tests/setup";
import { createCipher } from "@agent-base/core";
import { loadDotEnv } from "./env";
import {
  sseChunk,
  sseCompletion,
  sseHead,
  sseTail,
  type ChatScript,
} from "./stub-chat";

// 输入框恢复要等接口往返（dev server 首次调用还需按需编译，实测 2 秒上下），与相邻断言同一预算
export const INPUT_SETTLE = 30_000;

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);
const cipher = createCipher(process.env.MASTER_KEY!);

export const FINAL_TEXT = "现在是 **12:00**，通知已发出。\n\n- 已通知 1 人";
export const FINAL_FIRST = "现在是 **12:00**";
export const FINAL_REST = "，通知已发出。\n\n- 已通知 1 人";
export const NOTIFY_ARGS = { message: "退款已处理" };
/** 带「直接」二字时：不查时间直接调 notify，且调之前先吐一句旁白（模型常在调工具前说一句话） */
export const NARRATION = "我先发个通知。";
/** 带「长文」二字时：最终回答换成 40 行占位文字，闸门 C 卡在第 30 行之后 */
export const LONG_TEXT = Array.from(
  { length: 40 },
  (_, i) => `第 ${i + 1} 行：这是一段用来把消息区撑出滚动条的占位文字。`,
).join("\n\n");
// 每轮模型调用的思考过程（桩模型都会输出，用来验证思考区的展开 / 折叠）
export const REASONING = {
  time: "用户想知道时间，先调用 get_time。",
  notify: "需要发通知，这是敏感工具，先发起调用等批准。",
  final: "信息齐了，组织回答。",
  read: "用户要我参考附件，先读参考文档。",
};

// --- e2e 内桩服务：openai-compatible 模型（SSE 分块）+ 工具端点（get_time 普通，notify 敏感） ---
// 模型脚本：没调过 get_time → 调 get_time；挂了 notify 且没调过 → 调 notify；否则给最终回答。
// 用户消息里带「慢」字时，模型每次响应延迟 5 秒（用来制造"运行中刷新页面"的场景）。
// 带「流式」二字时分三处闸门放行：A 第一轮思考完、B 最后一轮思考完、C 正文写到一半——测试在闸口断言界面状态，不靠计时。
let stubServer: Server;
let stubPort = 0;
const stubBaseUrl = () => `http://127.0.0.1:${stubPort}`;
const gates: Record<string, (() => void) | undefined> = {};
const waitGate = (name: string) =>
  new Promise<void>((resolve) => (gates[name] = resolve));
/** 等桩模型走到闸口（此时界面状态是确定的）。 */
export const gateReady = (name: string) =>
  expect
    .poll(() => typeof gates[name] === "function", { timeout: 30_000 })
    .toBe(true);
/** 放行。 */
export function openGate(name: string): void {
  gates[name]!();
  gates[name] = undefined;
}

export function startStub(): Promise<void> {
  const json = (res: import("node:http").ServerResponse, body: unknown) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  stubServer = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "GET" && req.url === "/get_time")
        return json(res, { time: "12:00" });
      if (req.method === "POST" && req.url === "/notify")
        return json(res, { ok: true, echo: body });
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        const parsed = JSON.parse(body) as {
          messages: Array<{
            role: string;
            content: unknown;
            tool_call_id?: string;
          }>;
          tools?: Array<{ function: { name: string } }>;
        };
        const lastUser = [...parsed.messages]
          .reverse()
          .find((m) => m.role === "user");
        const userText =
          typeof lastUser?.content === "string" ? lastUser.content : "";
        const called = (id: string) =>
          parsed.messages.some(
            (m) => m.role === "tool" && m.tool_call_id === id,
          );
        const hasNotify =
          parsed.tools?.some((t) => t.function.name === "notify") ?? false;
        // 带「参考」二字且本次运行暴露了 read_skill_attachment：按系统提示里披露的 Skill 名与首个附件路径调用它
        const systemText = parsed.messages.find(
          (m) => m.role === "system",
        )?.content;
        const skillName =
          typeof systemText === "string"
            ? /`skillName` 为 `([^`]+)`/.exec(systemText)?.[1]
            : undefined;
        const attachBlock =
          typeof systemText === "string"
            ? systemText.slice(systemText.lastIndexOf("可用附件"))
            : "";
        const filename =
          /^- (references\/\S+\.md)$/m.exec(attachBlock)?.[1] ??
          /^- (\S+)$/m.exec(attachBlock)?.[1];
        const hasRead =
          parsed.tools?.some(
            (t) => t.function.name === "read_skill_attachment",
          ) ?? false;
        // 迭代 2 确定性分支（与 packages/stub-model 一致）：评审 → 固定分；摘要 → 固定摘要；子智能体工具 → 发起一次调用
        const judge =
          typeof systemText === "string" &&
          systemText.startsWith("[AGENT_BASE_EVAL_JUDGE]");
        const summary =
          typeof systemText === "string" &&
          systemText.startsWith("[AGENT_BASE_SUMMARY]");
        const sub = parsed.tools
          ?.map((t) => t.function.name)
          .find((n) => n.startsWith("run_subagent_"));

        if (judge)
          return sseCompletion(res, {
            content: JSON.stringify({
              score: 4,
              reason: "stub：回答基本准确完整",
            }),
          });
        if (summary)
          return sseCompletion(res, { content: "stub 摘要：用户叫小明。" });
        if (sub && !called("call_sub"))
          return sseCompletion(res, {
            toolCalls: [
              { id: "call_sub", name: sub, args: { input: userText } },
            ],
          });
        // 带「参考」就只读附件、不查时间
        const wantsRef = userText.includes("参考") && hasRead;
        const step =
          wantsRef && skillName && filename && !called("call_read")
            ? "read_skill"
            : !wantsRef &&
                !userText.includes("直接") &&
                !called("call_get_time")
              ? "get_time"
              : hasNotify && !called("call_notify")
                ? "notify"
                : "final";
        const script: ChatScript =
          step === "get_time"
            ? {
                reasoning: REASONING.time,
                toolCalls: [
                  { id: "call_get_time", name: "get_time", args: {} },
                ],
              }
            : step === "notify"
              ? {
                  reasoning: REASONING.notify,
                  toolCalls: [
                    { id: "call_notify", name: "notify", args: NOTIFY_ARGS },
                  ],
                }
              : step === "read_skill"
                ? {
                    reasoning: REASONING.read,
                    toolCalls: [
                      {
                        id: "call_read",
                        name: "read_skill_attachment",
                        args: { skillName, filename },
                      },
                    ],
                  }
                : { reasoning: REASONING.final, content: FINAL_TEXT };
        const reply = async () => {
          if (!userText.includes("流式")) return sseCompletion(res, script);
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          });
          if (step !== "final") {
            res.write(sseHead({ reasoning: script.reasoning }).join(""));
            await waitGate("A");
            if (step === "notify" && userText.includes("直接"))
              res.write(sseChunk({ content: NARRATION }));
            res.write(sseHead({ toolCalls: script.toolCalls }).join(""));
            res.end(sseTail("tool_calls"));
            return;
          }
          const lines = userText.includes("长文")
            ? LONG_TEXT.split("\n\n")
            : null;
          res.write(sseHead({ reasoning: script.reasoning }).join(""));
          await waitGate("B");
          res.write(
            sseChunk({
              content: lines ? lines.slice(0, 30).join("\n\n") : FINAL_FIRST,
            }),
          );
          await waitGate("C");
          res.write(
            sseChunk({
              content: lines ? lines.slice(30).join("\n\n") : FINAL_REST,
            }),
          );
          res.end(sseTail("stop"));
        };
        if (userText.includes("慢")) setTimeout(reply, 5000);
        else void reply();
        return;
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
}

/** 每个用例前：清库、建管理员账号、起真实 worker（连上面的桩模型）。 */
export async function resetChatBackend({
  request,
}: {
  request: APIRequestContext;
}): Promise<void> {
  await resetDb();
  await request.post("/api/auth/setup", {
    data: { email: "admin@example.com", password: "admin-password" },
  });
  stubPort = (stubServer.address() as { port: number }).port;
  await startWorker();
}

export async function closeStub(): Promise<void> {
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
}

/** 落一个智能体草稿：挂 get_time；withNotify 时再挂敏感工具 notify。返回智能体 id。 */
export async function seedAgent(
  name: string,
  withNotify: boolean,
): Promise<string> {
  const providerId = randomUUID();
  const agentId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', ${stubBaseUrl() + "/v1"}, ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  await db.execute(
    sql`insert into tools (id, name, description, kind, sensitive, input_schema, http_method, http_url, http_param_location)
        values (${randomUUID()}::uuid, 'get_time', '查询当前时间', 'http', false, '{"type": "object", "properties": {}}'::jsonb, 'GET', ${stubBaseUrl() + "/get_time"}, 'query')
        on conflict (name) do update set http_url = excluded.http_url`,
  );
  await db.execute(
    sql`insert into tools (id, name, description, kind, sensitive, input_schema, http_method, http_url, http_param_location)
        values (${randomUUID()}::uuid, 'notify', '发送通知（敏感）', 'http', true, ${JSON.stringify({ type: "object", properties: { message: { type: "string" } }, required: ["message"] })}::jsonb, 'POST', ${stubBaseUrl() + "/notify"}, 'body')
        on conflict (name) do update set http_url = excluded.http_url`,
  );
  // 工具是全局唯一的：第二个智能体复用同名工具
  const toolIds = (await db.execute(
    sql`select id, name from tools where name in ('get_time', 'notify')`,
  )) as unknown as { rows: Array<{ id: string; name: string }> };
  const timeToolId = toolIds.rows.find((t) => t.name === "get_time")!.id;
  const notifyToolId = toolIds.rows.find((t) => t.name === "notify")!.id;
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, system_prompt, policy) values (${agentId}::uuid, ${name}, ${providerId}::uuid, 'chat', '你是助手。', ${JSON.stringify({ maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null })}::jsonb)`,
  );
  await db.execute(
    sql`insert into agent_tools (agent_id, tool_id) values (${agentId}::uuid, ${timeToolId}::uuid)`,
  );
  if (withNotify)
    await db.execute(
      sql`insert into agent_tools (agent_id, tool_id) values (${agentId}::uuid, ${notifyToolId}::uuid)`,
    );
  return agentId;
}

export async function loginAs(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

/** 某智能体的运行 mode，按创建时间正序。 */
/** 展开消息下方的过程面板：运行结束的瞬间面板可能还是自动展开态，直接点反而把它折起来，所以只在折叠时才点。 */
export async function openProcessPanel(
  page: Page,
  steps: number,
): Promise<void> {
  const summary = page.getByText(new RegExp(`过程 · ${steps} 步`));
  await expect(summary).toBeVisible({ timeout: 60_000 });
  const details = summary.locator("xpath=ancestor::details[1]");
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open)))
    await summary.click();
  await expect(details).toHaveAttribute("open", "");
}

export async function runModes(agentId: string): Promise<string[]> {
  const result = (await db.execute(
    sql`select mode from runs where agent_id = ${agentId}::uuid order by created_at`,
  )) as { rows: Array<{ mode: string }> };
  return result.rows.map((r) => r.mode);
}

/** 经接口在会话里发一条消息，等运行结束（敏感工具待审批的运行也算「停下来了」）。返回运行与会话 id。 */
export async function sayAndWait(
  request: APIRequestContext,
  agentId: string,
  message: string,
  sessionId: string | null = null,
): Promise<{ runId: string; sessionId: string }> {
  // 首条消息的会话 id 由客户端生成（与对话页一致），不传就不建会话
  const res = await request.post(`/api/agents/${agentId}/chat/runs`, {
    data: {
      message,
      sessionId: sessionId ?? randomUUID(),
      target: "production",
    },
  });
  expect(res.status()).toBe(201);
  const { runId } = (await res.json()) as { runId: string };
  await expect
    .poll(
      async () =>
        (
          (await (await request.get(`/api/runs/${runId}`)).json()) as {
            run: { status: string };
          }
        ).run.status,
      { timeout: 30_000 },
    )
    .toMatch(/^(succeeded|failed|waiting_approval)$/);
  const rows = (await db.execute(
    sql`select session_id from runs where id = ${runId}::uuid`,
  )) as unknown as { rows: Array<{ session_id: string | null }> };
  return { runId, sessionId: rows.rows[0]!.session_id! };
}

/** 直接造 `count` 条已完成的 api 运行（可挂到同一会话），用于列表 / 回放翻页。 */
export async function seedRuns(
  agentId: string,
  count: number,
  sessionId?: string,
): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  for (const [i, id] of ids.entries()) {
    await db.execute(
      sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, token_usage, execution_ms, created_at, started_at, finished_at, session_id)
          values (${id}::uuid, ${agentId}::uuid, ${sessionId ? "chat" : "api"}, 'succeeded', '{}'::jsonb, ${`消息 ${i}`}, 'ok', '{}'::jsonb, 10, now() + (${i} || ' milliseconds')::interval, now(), now(), ${sessionId ?? null}::uuid)`,
    );
  }
  return ids;
}
