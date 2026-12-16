# API 接入文档

用智能体的 API key 从外部系统发起运行、取回结果。所有接口都是 JSON over HTTP，流式结果走标准 SSE。

- 接口地址：`https://<你的部署域名>`（本地调试时形如 `http://localhost:3000`），下文记作 `{BASE}`。
- 智能体 ID：智能体详情页网址 `/agents/{agent_id}` 里的那段。
- API key：智能体卡片「API key」→「签发」。重置后旧 key 立即失效。

## 1. 鉴权

每个请求都带请求头：

```
Authorization: Bearer <API_KEY>
```

key 无效返回 `401`；key 有效但运行不属于该智能体返回 `404`（不暴露他人的运行）。

## 2. 发起运行

```
POST {BASE}/v1/agents/{agent_id}/runs
Content-Type: application/json
```

请求体：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | string | 是 | 用户消息，不能为空 |
| `session_id` | string | 否 | 会话 ID；同一 ID 的多次运行共享上下文（不传则每次都是新会话） |
| `version` | number | 否 | 指定已发布的版本号；不传用最新发布版本（生产） |

成功返回 `201`：

```json
{ "run_id": "3f0c…" }
```

错误：`400` 请求体不是 JSON 或 `message` 为空；`401` key 无效；`404` 智能体或指定版本不存在；`409` 智能体还没有已发布版本。

## 3. 查询结果

```
GET {BASE}/v1/runs/{run_id}
```

```json
{
  "status": "succeeded",
  "final_output": "处理结果正文……",
  "failure_reason": null,
  "step_count": 7,
  "tokens": { "input": 1234, "output": 567 }
}
```

`status` 取值：`queued`（排队）→ `running`（执行中）→ `succeeded` / `failed`；敏感工具等待人工审批时为 `waiting_approval`，批准后继续；等待时长受智能体策略 `approvalTimeoutMinutes` 限制（默认 60 分钟，`null` 为不限），超时以 `failed` 结束、`failure_reason` 为 `approval_timeout`（被拒绝为 `approval_rejected`）。建议每 1～2 秒轮询一次，直到进入 `succeeded` / `failed`；失败时看 `failure_reason`。

## 4. 订阅事件流（可选）

```
GET {BASE}/v1/runs/{run_id}/events
Accept: text/event-stream
```

SSE 事件（`event:` 名 + JSON `data:`）：

| event | data | 含义 |
| --- | --- | --- |
| `step` | `{ "seq": 2, "type": "tool_call" }` | 一个步骤已落库：`model_call` / `tool_call` / `tool_result` / `final` 等 |
| `reasoning_delta` | `{ "text": "…", "turn": 1 }` | 思考过程增量 |
| `delta` | `{ "text": "…", "turn": 1 }` | 回答正文增量 |
| `status` | `{ "status": "succeeded" }` | 运行状态变化 |

连接时先补发已有的步骤与当前状态，然后实时推送；运行进入 `succeeded` / `failed` 后服务端主动关流。只需要最终结果的话，用第 3 节轮询即可。

## 5. 示例

### curl

```bash
# 发起运行
curl -X POST {BASE}/v1/agents/{agent_id}/runs \
  -H "Authorization: Bearer <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"message": "帮我查一下今天的天气"}'
# → {"run_id": "…"}

# 轮询结果
curl {BASE}/v1/runs/{run_id} -H "Authorization: Bearer <API_KEY>"
```

### Node.js（18+，fetch + SSE）

```js
const BASE = process.env.AGENT_BASE_URL;
const KEY = process.env.AGENT_API_KEY;
const AGENT_ID = process.env.AGENT_ID;

const created = await fetch(`${BASE}/v1/agents/${AGENT_ID}/runs`, {
  method: "POST",
  headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
  body: JSON.stringify({ message: "帮我查一下今天的天气" }),
}).then((r) => r.json());
const runId = created.run_id;

const res = await fetch(`${BASE}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${KEY}` } });
let answer = "";
for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
  for (const line of chunk.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const event = JSON.parse(line.slice(5));
    if (event.text) answer += event.text; // delta / reasoning_delta
    if (event.status === "succeeded" || event.status === "failed") console.log(answer, event.status);
  }
}
```

### Python（requests）

```python
import os, time, requests

BASE, KEY, AGENT_ID = os.environ["AGENT_BASE_URL"], os.environ["AGENT_API_KEY"], os.environ["AGENT_ID"]
headers = {"Authorization": f"Bearer {KEY}"}

run_id = requests.post(
    f"{BASE}/v1/agents/{AGENT_ID}/runs",
    headers={**headers, "Content-Type": "application/json"},
    json={"message": "帮我查一下今天的天气"},
).json()["run_id"]

while True:
    run = requests.get(f"{BASE}/v1/runs/{run_id}", headers=headers).json()
    if run["status"] in ("succeeded", "failed"):
        break
    time.sleep(1.5)
print(run["final_output"] or run["failure_reason"])
```

## 6. 控制台管理接口（`/api/*`，会话登录）补充

- **审批超时**：智能体 `policy.approvalTimeoutMinutes` 取 1～10080 的整数或 `null`（不限），缺省 60；对存量智能体同样生效（读取时补默认值）。到期的运行由 worker 置为 `failed` / `approval_timeout`，待批准的工具不会再被调用。
- **审批**：`POST /api/runs/{id}/approve` / `POST /api/runs/{id}/reject`；运行已不在 `waiting_approval` 时返回 `409`，`error` 为「运行不在待批准状态」。页面「审批」列出全部待审批运行（含子运行），侧栏入口显示待审批数量。每次批准 / 拒绝（以及超时自动拒绝）都会写入一条不可修改的审批记录（操作人、时间、工具与参数、开始等待时刻），在「审批 → 已处理」页签查看；没有修改或删除记录的接口。
- **告警指标 `approval_waiting`**：待审批运行条数（含子运行，按规则作用范围统计），`threshold` 必须是不小于 0 的整数，`windowMinutes` 对它无效；待审批条数大于阈值即通知。
- **出站地址校验（SSRF 防护）**：模型供应商 `baseUrl`（新建 / 编辑 / 测试连接）、MCP 源 `url`、HTTP 工具 `url`、告警规则 `webhookUrl` 在保存时校验——只允许 `http` / `https`，主机名不得是 `localhost` / `*.localhost` / `*.local` / `*.internal`，也不得解析到私网 / 回环 / 链路本地 / 云元数据地址。不通过返回 `400` 且**不保存**（MCP 源也不会发出发现请求），文案为「地址不允许指向内网 / 本机（SSRF 防护）；如确需访问，请把主机名加入 OUTBOUND_ALLOW_PRIVATE_HOSTS」（供应商接口另带 `fields[].path = "baseUrl"`）。放行名单是环境变量 `OUTBOUND_ALLOW_PRIVATE_HOSTS`（逗号分隔主机名，大小写不敏感）。

## 7. 常见问题

- **401**：key 错了、已被重置，或忘了 `Bearer ` 前缀。
- **409**：智能体还没发布，先在页面上「发布」。
- **一直 `waiting_approval`**：智能体挂了敏感工具，需要在「运行记录」里批准或拒绝。
- **超时**：单次运行受智能体策略限制（步数、总时长、工具时长），超时以 `failed` 结束，`failure_reason` 有原因。
- **用控制台的管理接口 `/api/*` 拉列表只有 20 条**：管理接口的列表都是服务端分页（`page` / `pageSize`，`pageSize` 上限 100），响应里有 `pagination` 块；`/v1` 没有列表接口，不受影响。
