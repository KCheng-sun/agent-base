# Tasks: agent-hosting-phase-1

实现任务一律 TDD：先写会失败的测试，再写实现让它通过。specs 定义行为，design 定义做法；两者冲突时停下来改设计文档，不边做边改。

## 1. 脚手架

- [x] 1.1 初始化 pnpm workspace：`apps/web`（Next.js）、`apps/worker`、`packages/core`、`packages/db`，共享 TypeScript 配置与 vitest，`.gitattributes` 统一 LF、`.gitignore`；验证 `pnpm install && pnpm -r typecheck && pnpm -r test` 全绿（允许空测试）
- [x] 1.2 本地开发用 Compose：Postgres 16 服务带健康检查，`.env.example` 给出 `DATABASE_URL`；验证 `docker compose up -d postgres` 后健康且 `psql` 可连
- [x] 1.3 选定并加入 ORM、校验库、UI 组件库、密码哈希与会话库，在 README「技术选型」各记一句理由；验证 `pnpm install` 成功且 README 列出四项

## 2. 数据库 schema 与迁移

- [x] 2.1 迁移机制：SQL 迁移文件 + 启动时以 Postgres 咨询锁保证单执行者，失败阻止启动；验证集成测试：对同一测试库并发执行两次迁移只应用一次，故意写坏的迁移使命令退出非零
- [x] 2.2 按 design D2 / D5 / D7 建表：`users`、`auth_sessions`、`model_providers`、`tool_sources`、`tools`、`skills`、`agents`、`agent_versions`、`conversations`、`runs`、`run_steps`（含 `claim_token`、`heartbeat_at`、`pending_approval`、`execution_ms`、`mode`、`failure_reason`）；验证迁移应用到空库成功，ORM 类型与 design 列清单一致

## 3. 认证与角色（spec: auth）

- [x] 3.1 密码哈希、"创建首个管理员"接口（仅当无任何用户）、登录 / 登出、HttpOnly 会话 cookie；验证集成测试覆盖：正确登录 302 到智能体列表、错误密码统一提示、无用户时可建首个 admin、有用户后非 admin 建用户被拒
- [x] 3.2 角色中间件：未登录访问内部接口返回 401、页面重定向到登录页、`admin` 限定路由对 `member` 返回 403；用户管理接口（admin）；验证集成测试覆盖上述四条
- [x] 3.3 登录页与首个管理员页；搭建 Playwright 冒烟框架（后续带页面的组往里追加断言）；验证 e2e：打开 `/` 被重定向到登录页，建首个 admin 后进入列表页

## 4. 模型供应商（spec: model-providers）

- [x] 4.1 密钥加密模块（AES-256-GCM，`MASTER_KEY` 缺失拒绝启动，掩码工具）；验证单元测试：加解密往返、错误密钥解密失败、掩码只露末 4 位、缺主密钥时初始化抛错
- [x] 4.2 OpenAI 兼容桩模型（测试夹具，可脚本化返回文本 / 工具调用 / 429 / 500 / 延迟）；验证单元测试：桩按脚本响应，并能记录收到的请求体
- [x] 4.3 `ModelClient` 与 `ToolExecutor` 接口（design D6）及 AI SDK 实现（openai-compatible / anthropic / openai 三类）；验证测试：对桩发起调用返回文本与 token 用量，不合法的 provider 类型报错
- [x] 4.4 供应商 CRUD 接口：admin 限定、必填校验、密钥加密与掩码、删除保护（被草稿引用时拒绝并列出）；验证集成测试覆盖 spec 全部场景
- [x] 4.5 "测试连接"（最小请求）；验证测试：对桩成功返回、桩返回 401 时返回鉴权失败
- [x] 4.6 供应商配置页（列表、表单、掩码、测试连接）；验证 e2e：member 访问被拒，admin 创建后列表出现该供应商且密钥为掩码

## 5. 工具注册（spec: tools）

- [x] 5.1 HTTP 工具执行器（方法 / URL / 请求头、参数放 body 或 query、超时、凭证解密）；验证单元测试：对本地 http 夹具验证 body / query 两种放置、非法参数不发出请求、超时中止
- [x] 5.2 内置示例 MCP server（`apps/example-mcp`，HTTP 传输，至少两个工具，其中一个为"发送通知"）与 MCP 工具源注册 / 发现（HTTP 与 SSE）；验证测试：连接示例 server 列出工具及 schema，连不上的地址注册失败并返回连接错误
- [x] 5.3 工具 CRUD：JSON Schema 校验、`sensitive` 标记、凭证加密与掩码、删除保护（草稿引用拒绝、仅已发布版本引用时允许删除）；验证集成测试覆盖 spec 全部场景
- [x] 5.4 工具库页面（列表、注册 MCP 源 / HTTP 工具表单、sensitive 开关）；验证 e2e：注册示例 MCP 源后工具出现，标记 sensitive 后刷新仍为 sensitive

## 6. Skills（spec: skills）

- [x] 6.1 Skill CRUD、附件上传 / 下载、删除保护；验证集成测试覆盖 spec 全部场景
- [x] 6.2 Skill 库页面（列表、markdown 编辑、附件）；验证 e2e：创建 skill 后列表出现，编辑正文后详情显示新内容

## 7. 智能体配置与版本（spec: agents）

- [x] 7.1 智能体草稿 CRUD、字段校验、默认运行策略、复制、软删除；验证集成测试覆盖 spec 全部场景
- [x] 7.2 发布与版本：解析引用为 `agent_versions.config` 快照、版本号递增、生产指针、回滚；验证集成测试：首次发布为 v1、发布后改提示 / 工具描述 / skill 正文不影响 v1 快照、轮换工具凭证后 v1 用新凭证、回滚不产生新版本
- [x] 7.3 API key：签发只显示一次、SHA-256 存储、常量时间比较、重置后旧 key 失效、`version` 参数钉住、删除后 404；验证集成测试覆盖 spec 全部场景
- [x] 7.4 智能体编辑页（基本信息、系统提示、挂载工具 / skills、运行策略）与版本页（列表、发布、回滚、key）；验证 e2e：创建草稿 → 发布 v1 → 修改后发布 v2 → 回滚到 v1，页面状态与接口一致

## 8. 运行循环与策略（spec: agent-runtime）

- [ ] 8.1 测试夹具 `FakeModelClient`（按次脚本化返回文本 / 工具调用 / 可重试错误）与 `FakeToolExecutor`（可脚本化成功 / 失败 / 慢）；验证单元测试：夹具按脚本返回并记录调用次数
- [ ] 8.2 系统提示组装（基础提示 + 挂载 skill 正文，未挂载不注入）；验证单元测试覆盖 skills spec 的两个注入场景
- [ ] 8.3 循环主体：模型 → 工具 → 结果 → 模型 → 结束，参数按 schema 校验失败回喂，一步多工具全部执行；验证单元测试：直接回答、多轮工具、参数缺失回喂、一步两工具四个场景步骤序列与 spec 一致
- [ ] 8.4 运行策略：步数上限、运行超时（不含等待）、工具超时、模型重试 / 备选 / 全部失败、连续工具失败、token 预算；验证单元测试逐一覆盖 spec 的每个策略场景，断言状态与 `failure_reason`
- [ ] 8.5 上下文窗口截断（保守估算 + 安全余量，系统提示不截断）；验证单元测试：超窗时最早消息被移除、系统提示与最近消息保留
- [ ] 8.6 每步持久化与恢复：每步写 `run_steps` 与 `runs.messages`；领取后从持久化状态重建，最后一步为无结果的 `tool_call` 时重新执行；验证集成测试：在第 2 步后中止执行器再恢复，运行从第 3 步继续、已完成工具不重做、步骤不丢
- [ ] 8.7 sensitive 工具暂停：写入 `pending_approval` 与待批准 `tool_call` 步骤、状态切为 `waiting_approval`、不执行；非 sensitive 直接执行；验证集成测试覆盖 run-approvals spec 的"触发暂停"与"非敏感不暂停"

## 9. 队列与 worker（spec: agent-runtime）

- [ ] 9.1 队列领取：`FOR UPDATE SKIP LOCKED` + `worker_id` + `claim_token`，可配置并发；验证集成测试：并发 2 时 5 个运行最多 2 个 running，两个 worker 争抢同一运行只有一个成功，`claim_token` 不匹配的条件更新影响 0 行
- [ ] 9.2 心跳与陈旧回收：5s 心跳、60s 阈值、重置为 `queued` 并清 `claim_token`；验证集成测试（缩短间隔）：伪造过期心跳被回收，正常心跳不被回收，被接管的旧 worker 下一次持久化失败并退出
- [ ] 9.3 worker 进程入口：领取 → 执行循环 → 持久化，`mode` 写入，优雅退出（完成当前步后停止）；验证测试：以 `FakeModelClient` 装配 worker 对测试库跑完一个 queued 运行，状态与步骤正确

## 10. 运行记录与观测（spec: run-tracing）

- [ ] 10.1 运行列表接口：按智能体 / 状态 / mode / 时间筛选，指标（成功率、平均步数、平均 token、p95 延迟）只统计 `mode = api`；验证集成测试：10 次 api 成功 + 5 次 playground 失败时成功率为 100%，筛选结果正确
- [ ] 10.2 运行详情接口：步骤时间线（含 token、模型名、错误）与失败原因；验证集成测试：超时失败的运行详情为 `failed` / `timeout`
- [ ] 10.3 Langfuse 导出：AI SDK OTel span + 工具 / 运行自定义 span，BatchSpanProcessor 发往 OTLP；验证测试：用 OTLP 收集夹具收到按 run id 关联的 trace 与步骤 span，收集夹具关闭时运行仍正常完成且日志有导出失败
- [ ] 10.4 运行列表页（筛选、指标）与详情时间线页（展开步骤）；验证 e2e：打开一次含工具调用的运行，展开 `tool_result` 看到完整参数与返回

## 11. 审批接口与 UI（spec: run-approvals）

- [ ] 11.1 批准 / 拒绝接口：原子状态切换、非 `waiting_approval` 返回 409、批准后回队列并以原参数恰好执行一次、拒绝为 `failed` / `approval_rejected`；验证集成测试覆盖 spec 全部场景，含"批准前无 tool_result"
- [ ] 11.2 运行详情页审批区（工具名、参数、批准 / 拒绝按钮）；验证 e2e：触发 sensitive 工具后详情显示待批准项，点击批准后运行完成

## 12. 调用入口（spec: run-invocation）

- [ ] 12.1 外部发起接口：API key 鉴权、`message` / `session_id` / `version`、返回 201 + run_id、无效 key 401、无发布版本 409、不存在的 version 404；查询接口返回状态 / 输出 / 原因 / 步数 / token；验证集成测试覆盖 spec 全部场景
- [ ] 12.2 会话：`session_id` 不存在则创建，输入与最终输出追加历史，同会话后续运行带历史；验证集成测试：两轮对话第二次模型请求包含第一轮内容
- [ ] 12.3 SSE：worker 内部流接口（内部 token）、web 按 `worker_id` 代理、终态关闭、已结束运行回放；验证测试：内部流按顺序推出状态 / 步骤 / 增量并在终态关闭，web 代理对已结束运行立即回放终态
- [ ] 12.4 Playground 页面：选草稿或版本、发送、流式文本、步骤折叠、新对话；验证 e2e：对桩模型对话看到流式文本与工具折叠项，"新对话"后历史清空

## 13. 自托管部署（spec: self-hosted-deployment）

- [ ] 13.1 生产 Compose：postgres、langfuse、web、worker，健康检查与依赖顺序，`.env.example` 列全变量；验证 `docker compose config` 通过，缺 `MASTER_KEY` 启动时 web / worker 退出并打印明确提示，数据库未就绪时 web / worker 不启动
- [ ] 13.2 种子数据：示例 MCP 工具源（含"发送通知"sensitive）与挂载它的示例智能体草稿，以"不存在同名"为幂等条件；验证集成测试：空库种入成功，再跑一次数量不变
- [ ] 13.3 README：`compose up` → 创建管理员 → 配模型供应商 → 发布示例 → 用 API key 发起运行的最短路径；验证 e2e 按文档步骤走通

## 14. 端到端集成检查

- [ ] 14.1 全链路 e2e（Compose 含桩模型容器）：创建管理员 → 配供应商指向桩 → 发布示例智能体 → API 发起运行 → SSE 收到步骤与终态 → 详情时间线 → 触发 sensitive 工具进入审批 → 批准 → 运行成功 → 列表指标正确；验证该 e2e 通过

## Workflow follow-up

- 逐条核对 `specs/` 中每个场景都有对应测试（verification-before-completion）。
- 代码评审（requesting-code-review）。
- 归档 change：`openspec archive agent-hosting-phase-1`，归档后核对主 spec 的 Purpose 无 TBD。
