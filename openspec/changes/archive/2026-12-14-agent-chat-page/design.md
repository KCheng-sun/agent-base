# Design

动机与范围见 proposal.md；界面、流程与展示规则的完整设计见 `docs/superpowers/specs/2026-12-09-agent-chat-page-design.md`（已批准），本文只记录技术决策。

## Context

- 事件流 `GET /v1/runs/{id}/events` 已接受会话 Cookie，只有步骤级事件（`step` / `status` / 终稿 `delta`），`waiting_approval` 期间保持打开，重连时从头重放步骤。
- 步骤内容只有 `GET /api/runs/{id}` 提供；敏感工具会留下「审批闸门 + 实际执行」两条同名同参的 `tool_call`。
- 会话历史由 worker 按 `session_id` 从已成功运行推导，前端只需每次带同一个 `sessionId`。
- web 包没有 DOM 测试环境（vitest 为 node 环境），界面只能靠 Playwright e2e；现有 shadcn 组件只有 button / card / input / label。

## Goals / Non-Goals

**Goals:**

- 聊天页的界面逻辑尽量落进可单测的纯函数，hook 只做副作用编排。
- 不改 worker、不改对外 `/v1` 接口；数据库只有一条放开 `runs_mode_check` 取值的迁移。

**Non-Goals:**

- 逐字流式、历史会话列表、会话按用户隔离、后台其余页面换壳。

## Decisions

- **D1 独立路由组 `(chat)/agents/[id]/chat`**：整屏布局，不带后台顶栏。替代方案是放在 `(app)` 里顶着顶栏——与已批准的线框图不符。登录保护走 `proxy.ts` 的默认规则，不需要新增配置。
- **D2 单独的发起接口 `POST /api/agents/{id}/chat/runs`**：固定生产版本、`mode = chat`。替代方案是给 `POST /api/runs` 加参数——那个接口的默认语义是「草稿快照」，混用容易出错。生产版本解析从 `startExternalRun` 抽成 `resolveRunTarget` 共用。
- **D3 新增 `mode = chat`，指标口径 `mode in (api, chat)`**：替代方案是直接记成 `api`——零改动，但运行记录会把页面聊天标成 API 调用，误导排查。代价是一条放开 CHECK 约束 `runs_mode_check` 的迁移。
- **D4 步骤详情用「事件触发 + 拉取运行详情」**：每收到 `step` / `status` 事件拉一次 `GET /api/runs/{id}`。替代方案：纯轮询详情（弃用事件流，产生无效请求）；扩充 SSE 的 `step` 事件（要改 worker、事件规格和测试）。运行最多几十步，多出的请求可忽略，换来运行中就能看到工具名和参数。
- **D5 纯函数 + 薄 hook**：`lib/chat-model.ts`（步骤归并、历史运行还原、事件到消息状态的归约）与 `lib/run-events.ts`（SSE 分片解析，从 Playground 抽出）在 node 下单测；`use-chat-run.ts` 只做请求、开流、状态更新。
- **D6 会话标识放在网址 `?session=`**：替代方案：localStorage（换设备或分享网址就丢）、会话表（Phase 1 明确会话是从运行派生的，不建表）。
- **D7 界面栈：shadcn 组件 + lucide 图标 + streamdown**：替代方案 assistant-ui、AI SDK `useChat` 的取舍见设计文档第 4 节。
- **D8 一次只有一个运行**：有未结束的运行时输入框禁用。会话历史只取已成功运行，并发会让上下文错乱。

## Risks / Trade-offs

- [详情请求乱序返回，旧结果覆盖新结果] → 请求按次序编号，只应用最新一次。
- [事件流在非终态时断开（代理超时、网络抖动）] → 流结束时运行若未到终态，自动重新开流，最多 3 次；仍失败在该条消息处提示刷新。
- [streamdown 与现有 Tailwind 4 配置不兼容或体积过大] → 接入时验证；不兼容则退回 `react-markdown` + `remark-gfm`。
- [`(chat)` 与 `(app)` 使用同一段动态路径 `/agents/[id]`] → 全路径不同，Next 允许；由 e2e 覆盖。
- [长输出或大参数撑爆过程面板] → 展开区限制高度并内滚动。
- [已通过的 phase-1 变更尚未归档，主规格为空] → 本变更的 MODIFIED 增量按 phase-1 增量里的原文整块复制；归档顺序为先 phase-1 后本变更。
