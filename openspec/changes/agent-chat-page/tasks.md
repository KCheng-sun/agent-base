# Tasks

## 1. 服务端：发起与查询

- [x] 1.1 从 `startExternalRun` 抽出版本解析 `resolveRunTarget(agentId, version?)`（指定版本或生产版本 → versionId + policy），`startExternalRun` 改用它；验证：行为不变，`tests/invocation.test.ts` 等现有测试全过
- [x] 1.2 `startChatRun`（mode = chat，绑定生产版本，记录 session_id）与新路由 `POST /api/agents/[id]/chat/runs`；验证：新测试 `tests/chat-run.test.ts` 通过——201 返回 runId、mode 为 chat、发布后改草稿仍按生产版本执行、session_id 落库、未发布 409、message 为空 400、智能体不存在 404、未登录 401
- [x] 1.3 `listRuns` 支持 `sessionId` 过滤，`GET /api/runs` 透传该参数；验证：`tests/runs.test.ts` 新增用例——同一智能体两个会话各一次运行，按 sessionId 只返回对应一条

## 2. 服务端：指标口径

- [x] 2.1 指标统计 `mode in (api, chat)`；验证：先在 `tests/runs.test.ts` 写失败用例（10 次 api 成功 + 2 次 chat 其中 1 次失败 → 成功率 11/12，playground 不计入），再改查询使其实现在；运行记录页 mode 筛选加 `chat`、指标标题改为「只统计 api / chat」

## 3. 前端基础：纯函数

- [x] 3.1 `lib/run-events.ts` 的 `readRunEvents(response, onEvent)`，Playground 改用；验证：`tests/run-events.test.ts` 通过（多事件、跨 chunk 的半包、未知事件忽略），`e2e/playground.spec.ts` 通过
- [x] 3.2 `lib/chat-model.ts` 的步骤归并；验证：`tests/chat-model.test.ts` 通过——普通工具 call + result 归一条并取 result 的耗时、敏感闸门 + 执行合并并标「已批准」、运行 approval_rejected 时标「已拒绝」、waiting_approval 时标「等待批准」、思考项带模型 / 耗时 / token、final 不单列、错误可见、合计步数与耗时
- [x] 3.3 `lib/chat-model.ts` 的历史还原与事件归约；验证：同文件新增用例通过——历史运行按时间正序还原为消息对、失败带原因、非终态标为进行中；`applyRunEvent` 处理 step / status / delta

## 4. 前端：聊天页

- [x] 4.1 依赖与组件：web 添加 `streamdown`，`pnpm shadcn add textarea scroll-area tooltip badge`；验证：`pnpm typecheck` 通过，构建不报错
- [ ] 4.2 路由与骨架：`(chat)/agents/[id]/chat/page.tsx`（取智能体与生产版本号，无生产版本重定向回详情页，不存在 404）与整屏布局、头部（返回 / 生产版本 v{n} / 新对话）、空会话欢迎语；验证：手工访问已发布智能体的聊天页可见，未发布的被带回详情页
- [ ] 4.3 `use-chat-run.ts` 与 `chat-console.tsx`：发送 → 发起运行 → 开事件流 → 实时状态行与过程面板 → 结束后用 streamdown 渲染回答；运行中禁用输入；新内容自动滚到底；验证：在 Compose 栈上与真实模型对话，回答与过程正确显示
- [ ] 4.4 `process-panel.tsx`：可折叠面板，标题「过程 · N 步 · X 秒」，展开列出步骤，每步可再展开看内容，长内容限高滚动；验证：手工查看一次含工具调用的运行，步骤、耗时、已批准标注正确
- [ ] 4.5 `approval-card.tsx`：waiting_approval 时显示工具名与参数、批准 / 拒绝；批准后显示「已批准，继续执行」，拒绝后显示已拒绝并以失败结束；验证：手工触发敏感工具，批准与拒绝各走一遍
- [ ] 4.6 会话恢复：会话 id 写入网址，「新对话」清空；进入时按 `/api/runs?agentId&sessionId&mode=chat` 还原，非终态的运行重新开流；流在非终态断开时自动重连最多 3 次；验证：手工完成两轮对话后刷新仍在，运行中刷新能接上
- [ ] 4.7 「使用」入口：智能体详情页（有生产版本时）与列表卡片；验证：e2e 断言已发布智能体有入口、未发布没有

## 5. 端到端验证与文档

- [ ] 5.1 e2e `e2e/chat.spec.ts` 用例一：登录 → 智能体详情 →「使用」→ 发送 → 看到过程步骤与回答 → 刷新后对话仍在；验证：`pnpm test:e2e` 通过
- [ ] 5.2 e2e 用例二：敏感工具 → 审批卡片 → 批准 → 回答出现；拒绝 → 显示已拒绝；验证：`pnpm test:e2e` 通过
- [ ] 5.3 README 最短路径补一句「使用」入口；验证：全仓 `pnpm -r typecheck` 0 错误，各包测试全过

## Workflow follow-up

- 先归档已完成的 `agent-hosting-phase-1`（主规格目前为空），再归档本变更，使 MODIFIED 增量落到主规格。
- 逐字流式输出（迭代项 B）另起变更。
