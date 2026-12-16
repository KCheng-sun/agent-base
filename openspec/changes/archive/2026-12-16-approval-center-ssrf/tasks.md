# Tasks

## 1. core：策略字段、告警指标、出站地址纯函数

- [x] 1.1 `packages/core/src/schemas.ts` 的 `runPolicySchema` 增加 `approvalTimeoutMinutes`（整数 1–10080，nullable，默认 60）；先写失败单测（缺省 60、`null` 原样保留、0 / 10081 / 1.5 拒绝）到 `packages/core/tests/`。验证：`pnpm --filter @agent-base/core test` 通过。
- [x] 1.2 `packages/core/src/alert.ts`：`alertMetricSchema` 加 `approval_waiting`；`validateAlertThreshold` 对它要求整数且 ≥ 0；`AlertPayloadInfo` 加可选 `samples`，`buildWebhookPayload` 为它生成「待审批运行 N 条（阈值 M）｜最近：…」文案（最多 3 条，不含窗口）；先写失败单测（文案、阈值 -1 / 0.5 拒绝、0 与 3 通过）。验证：core / worker 相关测试通过。
- [x] 1.3 新建 `packages/core/src/outbound-url.ts`：`parseOutboundUrl`、`isPrivateAddress`、`checkOutboundUrl`（输入 URL、解析出的 IP 列表、放行主机名列表；输出 `null` 或中文错误）；先写失败单测覆盖：`10.x / 172.16.x / 192.168.x / 127.x / 169.254.x / 0.0.0.0`、`::1 / fc00:: / fe80:: / ::ffff:10.0.0.1`、`localhost / a.localhost / x.local / y.internal`、`ftp:` / `file:` / 无主机、放行名单命中只跳过 IP 检查、公网地址通过。验证：`pnpm --filter @agent-base/core test` 通过并从 `index.ts` 导出。

## 2. db：告警指标约束迁移

- [x] 2.1 新增 `packages/db/migrations/0004_approval_waiting_metric.sql`（drop 并重建 `alert_rules_metric_check` 含 `approval_waiting`）并登记 `_journal.json`；`schema.ts` 的 check 同步；`packages/db/tests/schema.test.ts` 补用例：`approval_waiting` 可插入、未知指标仍被拒。验证：`pnpm --filter @agent-base/db test` 通过。

## 3. worker：超时扫描与待审批指标

- [x] 3.1 新建 `apps/worker/src/approval-timeout-scanner.ts` 的 `expireApprovalTimeouts({ db, now })`：取全部 `waiting_approval` 运行及申请时刻（`pending_approval.stepSeq` 对应 `tool_call` 步骤的 `started_at`，缺则 `started_at`），按 `policy.approvalTimeoutMinutes ?? 60` 筛超时项，逐条带状态守卫更新为 `failed / approval_timeout / finished_at` 并清领取字段，返回 id 列表；先写失败单测（超时→失败且 `tool_result` 不存在、未超时不动、`null` 不动、缺字段按 60、已被批准成 queued 的不被覆盖）。验证：`pnpm --filter @agent-base/worker test` 通过。
- [x] 3.2 `apps/worker/src/index.ts` 增加定时器 `APPROVAL_TIMEOUT_POLL_INTERVAL_MS`（默认 60 s，防重入）调用 3.1，了结的 id 打 warn 日志。验证：worker 单测不受影响；本地起 worker 后把一条 waiting 运行的策略改为 1 分钟并回拨步骤时间，观察到被了结。
- [x] 3.3 `apps/worker/src/alert-scanner.ts`：`approval_waiting` 指标 = 作用范围内 `waiting_approval` 条数（含子运行），`breached = value > threshold`，事件与通知带最近 3 条「智能体 / 工具」摘要；先在 `alert-scanner.test.ts` 写失败用例（注入假 `fetch`：有待审批通知一次且文案含智能体与工具名、多个周期不重复、处理后重新武装再通知、`agent_id` 作用范围、阈值 2 时 1 条不触发）。验证：worker 测试通过。

## 4. web 服务层

- [x] 4.1 新建 `apps/web/src/lib/server/approvals.ts`：`listPendingApprovals(paging)`（内连 `agents`，左连申请时刻步骤，按申请时刻升序，`paginate`）与 `countPendingApprovals()`；先写失败单测 `apps/web/tests/approvals.test.ts`（等得久的在前、子运行带 `parentRunId`、参数摘要截 60 字、缺步骤退回 `started_at`、只含 waiting）。验证：`npx vitest run tests/approvals.test.ts` 通过。
- [x] 4.2 新建 `apps/web/src/lib/server/outbound.ts` 的 `assertOutboundUrl(url)`（core 纯函数 + `OUTBOUND_ALLOW_PRIVATE_HOSTS` + 可注入的 `dns.lookup`）；先写失败单测 `apps/web/tests/outbound.test.ts`（内网 / `localhost` 被拒、放行名单通过、解析到 `127.0.0.1` 的域名被拒、解析失败报错、合法公网通过）。验证：该文件通过。
- [x] 4.3 四处接入 `assertOutboundUrl`：`model-providers.ts` 创建 / 更新、`tools.ts` 的 `registerMcpSource`（在 `discoverMcpTools` 之前）与 `createHttpTool` / `updateTool`、`alerts.ts` 的创建 / 更新；失败时接口返回 400 与中文错误，前端表单就地显示；在既有 `tools / alerts / model-providers` 单测里补「内网地址被拒且不落库、不发起发现请求」用例。验证：对应 vitest 文件通过。
- [x] 4.4 `apps/web/src/lib/ui/labels.ts` 增加 `failureReasonText`（`approval_rejected`→「审批被拒绝」、`approval_timeout`→「审批超时，已自动拒绝」，其它原样）与 `ALERT_METRIC.approval_waiting = "待审批运行数"`；先补 `ui-labels.test.ts`；运行详情页失败提示改用 `failureReasonText`。验证：单测通过，详情页对 `approval_timeout` 运行显示中文。

## 5. web 界面

- [x] 5.1 智能体表单：`PolicyField` 增加「审批超时（分钟）」（`placeholder="不限"`，空 → `null`），`agent-edit-form.tsx` 提交换算；e2e `agents` 相关用例先改为断言该字段存在并可设为不限后保存回显。验证：该 e2e 通过，`agent-edit-form` 既有单测通过。
- [x] 5.2 告警规则表单：指标下拉新增「待审批运行数」，阈值提示改为「不小于 0 的整数」，窗口字段对该指标禁用；e2e `alerts` 先补「新建待审批规则出现在表中，指标显示待审批运行数；阈值 -1 就地报错」。验证：该 e2e 通过。
- [x] 5.3 审批页 `apps/web/src/app/(app)/approvals/page.tsx`：`PageHeader`（说明「敏感工具调用前的批准，超时会自动拒绝」）+ `Card` 包 `Table`（智能体、工具、参数摘要（`max-w-md` + `TruncatedText`）、等待时长、来源、操作：`RunApprovalActions` + 「查看」链接）+ 卡片底部 `Pager`（`?page=`）+ `Empty`「暂无待审批的运行」；先写 e2e `apps/web/e2e/approvals.spec.ts`（造 2 条 waiting 运行，其中 1 条子运行：两行与「子运行」标注、点「批准」后行消失并 toast、空库时空态）。验证：该 e2e 通过。
- [x] 5.4 侧栏：`nav-links.tsx` 主组加「审批」（lucide `Hand`，`/approvals`）并按 `pendingApprovals` 渲染 `SidebarMenuBadge`；`(app)/layout.tsx` 调 `countPendingApprovals()` 传入；e2e `shell` 先改为断言 member 七项 / admin 九项、有 2 条待审批时角标「2」、处理完后消失。验证：`shell.spec.ts` 通过。
- [x] 5.5 `e2e/a11y.spec.ts` 页面清单加 `/approvals`；`tests/ui-conventions.test.ts` 对新文件照常通过。验证：a11y 用例通过。
- [x] 5.6 视觉基线：若 `e2e/visual/pages.spec.ts` 的栏目截图受侧栏新增入口影响，按文档用 `--update-snapshots` 刷新并逐张核对差异只在侧栏。验证：`pnpm test:e2e:visual` 通过。

## 6. 顺带债务

- [x] 6.1 `apps/web/src/lib/run-flow.ts` 的重连路径补单测（`run-flow.test.ts`：注入的 source 在非终态连续断开 → 重连 3 次后停止且状态保持；退避延迟改为可注入，测试传 0）。验证：该文件通过。
- [x] 6.2 删除各页面里不可达的「请先登录。」分支（`rg -n "请先登录" apps/web/src`，11 处；布局门禁已重定向），`PageHeader` import 若因此不再使用一并清理。验证：`npx tsc --noEmit -p tsconfig.json` 无错误，`auth.spec.ts`（会话失效跳登录页）通过。

## 7. 配置、文档与全量验证

- [x] 7.1 `.env.example` 与 `compose.yaml` 的 `&app_env` 增加 `OUTBOUND_ALLOW_PRIVATE_HOSTS`（compose 默认 `example-mcp`，注释说明逗号分隔、本地调试把 `localhost` 加入）；`apps/web/docs/api.md` 与内置 API 文档页补充：策略字段 `approvalTimeoutMinutes`、指标 `approval_waiting`、四处地址校验的 400 文案、批准 / 拒绝对非等待状态返回 409。验证：`docs/api/page.tsx` 渲染无错。
- [x] 7.2 README 部署说明补「升级注意」：默认 60 分钟审批超时对存量智能体生效（设为不限可关闭）、内网地址需加入放行名单、迁移 `0004`。验证：文档可见。
- [x] 7.3 全量验证：根目录 `pnpm test`、`pnpm -r typecheck`、`next build`（占位 `DATABASE_URL` / `MASTER_KEY`）、e2e `approvals / shell / alerts / agents / a11y / auth`、`openspec validate approval-center-ssrf --strict`。验证：全部通过。

## Workflow follow-up

- 实现完成并验证后：`/openspec-archive-change approval-center-ssrf`（主规格合入时 `ui-app-shell` 与 `alerting` 为 MODIFIED 整块替换）。
- 演示：compose 起栈后用 `demo-webhook` 验证待审批通知，并把一条运行挂起超过 1 分钟观察自动拒绝。
