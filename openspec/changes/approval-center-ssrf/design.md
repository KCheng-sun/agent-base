# Design

## Context

- 审批现状：循环在调用 sensitive 工具前先 `saveStep`（tool_call 步骤，带 `startedAt`）再 `setStatus("waiting_approval", { pendingApproval: { stepSeq, toolCalls } })`（`packages/core/src/agent-loop.ts`）；`approveRun` / `rejectRun`（`apps/web/src/lib/server/runs.ts`）是带状态守卫的原子更新，批准把运行置回 `queued` 并清领取信息，worker 领取后凭 `pending_approval.toolCalls[].call.id` 注入 `approvedToolCallIds` 续跑。入口只有运行详情页的 `RunApprovalActions` 与对话里的 `ApprovalCard`。
- 告警：`alert_rules`（`metric` 受 check 约束、`threshold real`、`agent_id` 可空、`webhook_kind/url`、`breach_since`），worker `scanAlerts` 每 60 s 一轮，越界通知一次、恢复后重新武装；webhook 三种请求体由 core `alert.ts` 构造。
- 出站地址：`providerCreateSchema.baseUrl`、`toolSourceCreateSchema.url`、`httpToolCreateSchema.url`、`alertRuleCreateSchema.webhookUrl` 都只有 `z.string().url()`；`registerMcpSource` 先 `discoverMcpTools` 再落库，保存前没有任何检查。
- 运行策略是 jsonb（`agents.policy` → 发布进版本快照 → 复制到 `runs.policy`），zod schema 加字段不需要迁移；存量运行 / 版本的 policy 没有新字段。
- 侧栏：`NavLinks` 是客户端组件，`(app)/layout.tsx` 是服务端组件；主规格 `ui-app-shell` 的栏目清单落后于代码（缺评测、告警）。
- worker 测试惯例：`apps/worker/tests/*.test.ts` 直连测试库（`TRUNCATE` + 插入），`alert-scanner.test.ts` 注入假 `fetch`。

## Goals / Non-Goals

**Goals:**

- 一处看全部待审批并就地处理；等待过久的审批自动了结；有待审批时能被通知到。
- 四类出站地址在保存时统一过一道 SSRF 校验，compose 内网示例不受影响。
- 复用现有的状态机、扫描器骨架、webhook 通道、分页器与批准 / 拒绝接口，不新增依赖与配置面。

**Non-Goals:**

- 「改参数后继续」「子运行审批后父运行自动续跑」（迭代 5，改循环暂停 / 恢复路径）。
- 运行时出站请求的出口过滤（见风险）。
- 批量批准 / 拒绝；审批历史页（运行记录已能按状态筛选）。

## Decisions

### D1 审批页：服务端渲染 + 复用批准 / 拒绝接口

- 新页 `apps/web/src/app/(app)/approvals/page.tsx`（服务端组件），查询函数放 `apps/web/src/lib/server/approvals.ts` 的 `listPendingApprovals(paging)`：`runs.status = 'waiting_approval'`，内连 `agents` 取名称，左连 `run_steps`（`run_id` 相同且 `seq = (pending_approval->>'stepSeq')::int`）取「申请时刻」`started_at`（缺步骤时退回 `runs.started_at`），按申请时刻升序（等得最久的在前），`paginate` 分页（URL `?page=`，`Pager`）。
- 行内容：智能体、工具名（`pendingApproval.toolCalls[].call.name`，多个用「、」）、参数摘要（首个调用 `JSON.stringify(args)` 截 60 字）、等待时长（相对时间文案，与运行列表口径一致）、来源 `runModeLabel(mode)` + 子运行标注（`parentRunId` 非空）、「查看」链接到 `/runs/{id}`、`RunApprovalActions`（已含 `router.refresh()`，服务端页面刷新后行消失）。
- 不新建 API：批准 / 拒绝沿用 `POST /api/runs/{id}/approve|reject`（409 语义已有）。
- 备选：做成客户端轮询页——否，与其它列表页不一致且多一套状态。

### D2 超时：策略字段 + worker 扫描器

- `runPolicySchema` 增加 `approvalTimeoutMinutes: z.number().int().min(1).max(10_080).nullable().default(60)`；读取时 `policy.approvalTimeoutMinutes ?? 60`（存量 jsonb 缺字段按默认处理；`null` = 不限）。默认值取平台设计 §5.9「默认超时自动拒绝」，60 分钟。
- `apps/worker/src/approval-timeout-scanner.ts` 的 `expireApprovalTimeouts({ db, now })`：一次查询取全部 `waiting_approval` 运行及其申请时刻，在内存里筛出超时的，逐条做带状态守卫的更新（`failed` / `approval_timeout` / `finished_at` / 清 `worker_id、claim_token`），返回了结的 id 列表；`index.ts` 用独立定时器 `APPROVAL_TIMEOUT_POLL_INTERVAL_MS`（默认 60 s）调用，防重入标志与告警扫描同款。
- 备选：在 web 请求路径里顺手检查——否，没人打开页面就永远不超时；备选：挂到告警扫描里——否，两件事两个节奏，分开测。
- 失败原因文案：`labels.ts` 新增 `failureReasonText(reason)`（`approval_rejected`→「审批被拒绝」、`approval_timeout`→「审批超时，已自动拒绝」，其它原样），运行详情页的失败提示改用它；对话里 `ApprovalCard` 对 `approval_rejected` 的特殊展示不动。
- 子运行超时：子运行进入 waiting 时父运行早已按迭代 2 D6 的语义拿到「需要审批」结果并继续（iteration2 design §7），超时只了结子运行本身，父运行不回滚。

### D3 通知：告警规则新增指标 `approval_waiting`，不另建通知配置

- 指标值 = 作用范围内 `waiting_approval` 运行条数（`agent_id` 为空时全平台；含子运行），`breached = value > threshold`，阈值整数 ≥ 0（默认 0：有任何待审批即通知）；时间窗字段对该指标不参与计算。
- 复用 `breach_since` 去重与「恢复后重新武装」：有待审批 → 通知一次；处理完 → 重新武装；再出现 → 再通知。这正是「等待审批通知」需要的语义，且不新增配置项与扫描器。
- 需要迁移 `packages/db/migrations/0004_approval_waiting_metric.sql`：重建 `alert_rules_metric_check` 加入新值（check 约束不能 ALTER，只能 drop + add）。
- core `alert.ts`：`alertMetricSchema` 加枚举值，`validateAlertThreshold` 加分支（整数、≥ 0），`buildWebhookPayload` 为该指标生成「待审批运行 N 条（阈值 M）｜最近：智能体/工具、…」文案（最多列 3 条）；`AlertPayloadInfo` 增加可选 `samples?: string[]`。扫描器为该指标查条数并取最近 3 条摘要。
- 备选：全局「通知渠道」设置页——否，多一张表、一套表单，而告警规则已经表达了「谁、发到哪、是否启用」。

### D4 出站校验：core 纯函数 + web 侧异步包装，保存时校验

- core `packages/core/src/outbound-url.ts`：`parseOutboundUrl(url)`（协议 / 主机名 / 黑名单后缀）、`isPrivateAddress(ip)`（IPv4 私网 / 回环 / 链路本地 / 169.254.0.0/16；IPv6 `::1`、`fc00::/7`、`fe80::/10`、`::ffff:x.x.x.x` 映射地址按 IPv4 规则判）、`checkOutboundUrl(url, { resolved, allowHosts })` 组合判定并返回中文错误（含「如确需访问内网，请把主机名加入 OUTBOUND_ALLOW_PRIVATE_HOSTS」）。
- web `apps/web/src/lib/server/outbound.ts`：`assertOutboundUrl(url)` = core 解析 → 主机名在放行名单（env `OUTBOUND_ALLOW_PRIVATE_HOSTS`，逗号分隔，大小写不敏感）则只查协议 → 否则 `dns.lookup(host, { all: true })` 逐 IP 检查；解析失败按错误返回。四处调用：`createProvider/updateProvider`、`registerMcpSource`（必须在 `discoverMcpTools` 之前）、`createHttpTool/updateTool`、`createAlertRule/updateAlertRule`（含 `sendTestAlert`？——测试通知只对已保存规则发送，不再校验，避免存量内网规则连测试都发不出）。
- 放行名单只按主机名（不按 IP 段），够用且不会把整段内网放开；compose `*app_env` 加 `OUTBOUND_ALLOW_PRIVATE_HOSTS=example-mcp`，`.env.example` 注释说明；本地开发（`localhost` 的 MCP / webhook 调试）由开发者自行把 `localhost` 加入名单。
- 备选：运行时出口过滤（自定义 undici dispatcher / fetch agent 拒绝私网 IP）——能防 DNS 重绑定，但要改模型客户端、MCP 客户端、HTTP 工具执行、webhook 四条运行时路径，且 compose 内网示例 MCP 必须放行；留作后续加固，不在本次范围。

### D5 侧栏角标：服务端计数，客户端渲染

- `(app)/layout.tsx` 调 `countPendingApprovals()`（`status = 'waiting_approval'` 计数，`runs_status_idx` 已有）传给 `NavLinks`；`NavLinks` 在「审批」项后渲染 shadcn `SidebarMenuBadge`（无待审批时不渲染）。批准 / 拒绝后的 `router.refresh()` 会重新执行布局，角标随之更新。
- 图标用 lucide `Hand`（审批 = 人手介入），避免与评测的 `ClipboardCheck` 混淆。

### D6 顺带债务

- `followRun` 重连：`apps/web/tests/run-flow.test.ts` 新增用例——注入的 `createSource` 在非终态时连续断开 3 次，断言重连 3 次且第 4 次不再连；`run-flow.ts` 的退避用可注入的 `setTimeout` 或 `reconnectDelayMs: 0` 以免测试拖慢。
- 「请先登录」死分支：`(app)/layout.tsx` 的登录门禁已把未登录访问重定向到登录页，各页面里 `if (!user) return <PageHeader …/><p>请先登录。</p>` 的分支（`rg -n "请先登录" apps/web/src` 共 11 处）不可达；逐处核对后删除，以 `tsc` 与既有 e2e（会话失效跳登录页）为验证。

## Risks / Trade-offs

- [默认 60 分钟对存量智能体生效，升级后首轮扫描会了结早已挂起的审批] → proposal 标为 BREAKING；部署说明写明：不想超时的把策略设为「不限」。升级时通常正在等待的审批为零，影响面小。
- [保存时校验挡不住保存后的 DNS 重绑定] → 文档明示为已知残余风险；运行时出口过滤列为后续加固。
- [`approval_waiting` 通知依赖 60 s 告警扫描，不是实时] → 可接受：通知的目的是「别漏掉」，分钟级足够；扫描间隔可用 `ALERT_POLL_INTERVAL_MS` 调。
- [待审批通知与告警事件混在一张 `alert_events` 表] → 事件行记录 `metric_value = 条数`，告警页本就按指标展示，无需改表。
- [超时自动拒绝让运行变成 failed，可能推高 `error_rate` 触发告警] → 这是期望行为（没人处理的审批本来就是事故）。
- [角标计数每个后台页都查一次] → 单列索引计数，开销可忽略；不引入缓存。

## Migration Plan

1. 合并后先跑迁移（compose 的 `migrate` 服务自动执行 `0004`）：重建 `alert_rules_metric_check`。回滚：反向 SQL 重建旧约束即可，`approval_waiting` 规则需先删除。
2. 新策略字段是 jsonb，无数据迁移；存量 policy 缺字段按 60 处理。
3. 环境变量：`OUTBOUND_ALLOW_PRIVATE_HOSTS` 不设则不放行任何内网主机（compose 已内置 `example-mcp`）。
4. 部署顺序：migrate → worker（新扫描器）→ web。
