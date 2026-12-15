# agent-runtime Specification

## Purpose

平台自有的规划循环：模型决定调用哪些工具、拿到结果后继续思考直到给出最终答案；运行策略由平台强制执行，每一步持久化，worker 从队列领取并执行运行。

## Requirements

### Requirement: 规划循环
对一次运行，系统 SHALL 反复执行：以当前消息历史请求模型；若模型返回工具调用则执行并把结果加入历史；若模型返回最终回答则运行成功结束。

#### Scenario: 直接回答
- **WHEN** 模型对输入不请求任何工具调用，直接给出回答
- **THEN** 运行成功结束，最终输出为该回答，步骤为 1 个 model_call 加 1 个 final

#### Scenario: 多轮工具调用
- **WHEN** 模型先请求调用工具 A，拿到结果后又请求工具 B，然后给出回答
- **THEN** 运行成功结束，按顺序记录 model_call、tool_call、tool_result、model_call、tool_call、tool_result、model_call、final

### Requirement: 工具调用参数校验
系统 MUST 在执行工具前用工具的输入 schema 校验参数；不合法时 MUST NOT 调用工具，并把校验错误作为工具结果返回给模型。

#### Scenario: 参数缺失
- **WHEN** 模型请求调用 get_order 但缺少必填的 order_id
- **THEN** 工具不被调用，一条内容为"缺少 order_id"的 tool_result 加入历史，运行继续

### Requirement: 多工具调用
模型在同一步请求多个工具调用时，系统 SHALL 执行全部调用，并把每个结果按顺序加入历史；其中若有 sensitive 工具，按 run-approvals 能力处理。

#### Scenario: 一步两个工具
- **WHEN** 模型一步请求调用工具 A 和工具 B
- **THEN** 两个调用都被执行并记录，两个结果都加入历史，再做下一次模型调用

### Requirement: 步数上限
运行中模型调用次数超过 maxSteps 时，系统 MUST 终止运行，状态为 failed，原因为 step_limit_exceeded。

#### Scenario: 超过上限
- **WHEN** maxSteps 为 3 而模型在第 4 次调用后仍请求工具调用
- **THEN** 运行终止为 failed，原因 step_limit_exceeded，第 4 次请求的工具不被调用

### Requirement: 运行超时
运行的实际执行时长（不含 waiting_approval 等待）超过 timeoutMs 时，系统 MUST 终止运行，状态 failed，原因 timeout。

#### Scenario: 超时
- **WHEN** timeoutMs 为 1000，某次工具调用耗时 3 秒
- **THEN** 运行终止为 failed，原因 timeout

#### Scenario: 等待审批不计入
- **WHEN** 运行在 waiting_approval 停留 10 分钟后被批准并完成，总时长超过 timeoutMs 但实际执行时长未超
- **THEN** 运行成功

### Requirement: 工具超时
单个工具调用超过 perToolTimeoutMs 时，系统 MUST 中止该调用，把"工具超时"作为工具结果返回给模型。

#### Scenario: 工具超时
- **WHEN** perToolTimeoutMs 为 2000，工具 10 秒未返回
- **THEN** 调用被中止，tool_result 内容为超时错误，运行继续由模型决定下一步

### Requirement: 模型错误重试与备选
模型调用遇到可重试错误（限流、服务端错误、网络错误）时，系统 SHALL 指数退避重试，最多 maxRetries 次；仍失败且配置了 fallbackModel 时 SHALL 切换到备选模型继续；仍失败则运行 failed，原因 model_error。

#### Scenario: 重试成功
- **WHEN** 第一次模型调用返回 429，第二次成功
- **THEN** 运行继续，步骤记录中可见失败的那次调用

#### Scenario: 切换备选模型
- **WHEN** 主模型连续 maxRetries 次失败，fallbackModel 配置了另一个模型
- **THEN** 该次及后续模型调用使用 fallbackModel，运行继续

#### Scenario: 全部失败
- **WHEN** 主模型与备选模型均失败
- **THEN** 运行 failed，原因 model_error

### Requirement: 工具错误回喂模型
工具执行返回错误时，系统 SHALL 把错误信息作为工具结果加入历史并继续运行，不直接判定运行失败；连续 3 次工具调用失败则运行 MUST 终止，原因 repeated_tool_failures。

#### Scenario: 单次工具错误
- **WHEN** 工具 A 执行报错"服务不可用"
- **THEN** 运行继续，模型看到"服务不可用"后可重试或改用其他工具

#### Scenario: 连续三次失败
- **WHEN** 连续 3 次工具调用都报错
- **THEN** 运行终止为 failed，原因 repeated_tool_failures

### Requirement: token 预算
一次运行累计 token 用量超过 tokenBudget 时，系统 MUST 终止运行，状态 failed，原因 budget_exceeded；tokenBudget 为不限时不检查。

#### Scenario: 预算耗尽
- **WHEN** tokenBudget 为 1000，某次模型调用后累计用量为 1200
- **THEN** 运行终止为 failed，原因 budget_exceeded

### Requirement: 每步持久化与恢复
系统 MUST 在每一步（模型调用、工具调用、工具结果、最终输出）完成后立即持久化运行的消息历史、步骤记录与状态；worker 中断后运行 MUST 能从持久化状态继续；`tool_call` 与 `tool_result` 步骤的输入 MUST 包含调用标识 `callId`，子智能体工具结果步骤 MUST 记录所关联的子运行标识 `ref.runId`。

#### Scenario: worker 中途崩溃
- **WHEN** 运行在第 2 步完成后 worker 进程被杀，稍后重启
- **THEN** 运行从第 3 步继续，不重复执行已有结果的工具调用，不丢步骤记录

#### Scenario: 工具步骤带调用标识
- **WHEN** 模型请求两个工具调用并执行完成
- **THEN** 对应的 `tool_call` 与 `tool_result` 步骤各自记录 `callId`，可一一配对

### Requirement: 上下文窗口截断
每次模型调用前，若消息历史超过所选用模型的上下文窗口，系统 MUST 从最早的消息开始移除以保证请求不超限；系统提示与当前运行的用户消息不截断；移除消息时 MUST 不拆开含工具调用的 assistant 消息与其对应的 tool 结果消息。

#### Scenario: 长会话
- **WHEN** 会话累计消息超过模型上下文窗口
- **THEN** 请求模型时最早的消息被移除，系统提示和最近的消息保留，运行继续

#### Scenario: 不拆开工具调用配对
- **WHEN** 窗口边界落在一条请求了工具的 assistant 消息与其 tool 结果之间
- **THEN** 整组 assistant + 对应 tool 结果一起被移除，不留下孤立的 tool 消息或缺少结果的 tool_call

### Requirement: 运行队列与 worker
新运行 SHALL 以 queued 状态进入持久化队列；worker 以可配置并发数领取并执行；领取 MUST 保证一个运行同时只被一个 worker 执行。

#### Scenario: 并发上限
- **WHEN** 并发配置为 2 且队列中有 5 个运行
- **THEN** 任意时刻最多 2 个运行处于 running，其余保持 queued

#### Scenario: 不重复执行
- **WHEN** 两个 worker 同时尝试领取同一运行
- **THEN** 只有一个成功，另一个领取不到

### Requirement: 运行 mode
每次运行 SHALL 带 mode（api、playground、evaluation、chat）；mode MUST 随运行记录持久化，供指标统计过滤。chat 表示登录用户在聊天页对生产版本发起的运行。

#### Scenario: Playground 运行
- **WHEN** 用户从 Playground 发起运行
- **THEN** 运行记录的 mode 为 playground

#### Scenario: 聊天页运行
- **WHEN** 登录用户在智能体聊天页发送消息
- **THEN** 运行记录的 mode 为 chat，并绑定发起时的生产版本

### Requirement: 系统提示词披露已挂载 Skill 的附件清单
当智能体挂载的 Skill 包含附件时，系统组装的系统提示词 MUST 在对应 Skill 正文下方列出该 Skill 可按需读取的附件相对路径清单，并提示使用内置工具 `read_skill_attachment` 读取；不含附件的 Skill MUST NOT 附加冗余提示，且兼容未包含附件清单字段的历史版本快照。

#### Scenario: 挂载含附件的 Skill 运行
- **WHEN** 智能体挂载了包含 `references/banned-words.md` 与 `references/examples.md` 的 Skill 并发起运行
- **THEN** 发往模型的系统提示词同时包含该 Skill 的正文与这两个附件的相对路径清单

#### Scenario: 历史版本快照不含附件字段
- **WHEN** 运行一个在本变更之前发布的旧版本智能体（快照中的 `skills` 项无 `attachments` 字段）
- **THEN** 系统按无附件正常组装系统提示词，不报错且不注入附件读取工具

### Requirement: 内置只读工具 read_skill_attachment 按需读取文本附件
当且仅当本次运行挂载的 Skill 中至少有一个包含附件时，运行时 SHALL 自动向模型注册内置非敏感只读工具 `read_skill_attachment(skillName, filename)`；模型调用该工具时，执行器 MUST 校验目标 Skill 属于本次运行挂载集合，从数据库读取匹配附件的 UTF-8 文本并按单次长度上限截断返回；对未挂载的 Skill、不存在的文件名或非文本二进制附件 MUST 返回可读错误文本给模型（不崩溃运行）。

#### Scenario: 模型按需读取已挂载 Skill 的参考文档
- **WHEN** 智能体在运行过程中调用 `read_skill_attachment({ skillName: "bilingual-copy-humanizer", filename: "references/banned-words.md" })`
- **THEN** 工具调用无需人工审批，返回该附件的文本内容并记录正常 `tool_call` / `tool_result` 步骤

#### Scenario: 越权读取未挂载 Skill 或不存在的文件
- **WHEN** 模型尝试调用 `read_skill_attachment` 读取未挂载到当前智能体的 Skill 或不存在的文件名
- **THEN** 执行器返回明确错误文本（拒绝跨 Skill 访问），不泄露未挂载 Skill 的附件内容

#### Scenario: 无附件时不暴露内置工具
- **WHEN** 智能体未挂载任何 Skill 或挂载的 Skill 均无附件
- **THEN** 发往模型的工具列表中不包含 `read_skill_attachment`
