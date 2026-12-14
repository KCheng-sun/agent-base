# run-invocation Specification

## Purpose

运行的两种入口：外部系统用 Agent API key 异步发起运行并通过 SSE 消费步骤与文本增量；团队在 Playground 里以草稿或任一版本对话调试，带多轮会话。

## Requirements

### Requirement: 异步发起运行
外部接口 SHALL 提供按智能体 id 发起运行的方式：请求体含 message，可选 session_id 与 version；用该智能体的 API key 鉴权；返回 run_id，运行异步执行。

#### Scenario: 发起运行
- **WHEN** 用有效 key 提交 message="帮我查订单 123"
- **THEN** 返回 201 与 run_id，运行状态为 queued

#### Scenario: key 无效
- **WHEN** 用无效 key 发起运行
- **THEN** 返回 401，不创建运行

#### Scenario: 未发布智能体
- **WHEN** 对没有任何已发布版本的智能体发起运行
- **THEN** 返回 409，提示没有可用版本

#### Scenario: 钉住不存在的版本
- **WHEN** 请求带 version=v9 而该智能体没有 v9
- **THEN** 返回 404，不创建运行

### Requirement: 查询运行
外部接口 SHALL 提供按 run_id 查询运行状态与结果；结果包含状态、最终输出、失败原因（如有）、步数与 token 用量。

#### Scenario: 查询成功运行
- **WHEN** 运行已成功完成后查询
- **THEN** 返回 status=succeeded、最终输出、步数与 token 用量

### Requirement: SSE 事件流
系统 SHALL 为运行提供真流式 SSE 事件流，事件包含：状态变化（`status`）、步骤事件（`step`：model_call、tool_call、tool_result、final）、思考过程增量（`reasoning_delta`）与正文文本增量（`delta`）；模型生成期间 MUST 逐块实时推送增量而非等运行结束一次性下发，流在运行进入终态后结束。

#### Scenario: 消费完整运行
- **WHEN** 客户端订阅一个尚未开始或正在执行、模型分段产出思考与正文的运行
- **THEN** 在运行进入终态前依次收到多条 `reasoning_delta` 与 `delta` 事件、步骤与状态事件，收到终态事件后流关闭

#### Scenario: 订阅已结束的运行
- **WHEN** 客户端订阅一个已结束的运行
- **THEN** 收到完整步骤、最终输出增量（如有）与终态事件后流立即关闭

#### Scenario: 运行中途重连或刷新
- **WHEN** 客户端在运行执行到一半时重新订阅 SSE
- **THEN** 已落库的步骤与当前模型轮次尚未落库的缓冲增量不丢失，并无缝续接后续实时增量直至终态

### Requirement: 会话
带 session_id 的运行 SHALL 把输入与最终输出追加到该会话历史，后续同会话的运行 MUST 带上历史消息；session_id 不存在时 SHALL 创建新会话。

#### Scenario: 多轮对话
- **WHEN** 同一 session_id 先问"我叫小明"再问"我叫什么"
- **THEN** 第二次运行的模型请求包含第一轮的输入与输出

### Requirement: Playground 发起运行
系统 SHALL 允许登录用户在智能体对话弹窗中选择该智能体的草稿或任一已发布版本发起调试运行；选择草稿或非生产版本时运行的 mode MUST 为 playground，不计入生产指标。

#### Scenario: 调试草稿
- **WHEN** 用户在对话弹窗选择「草稿」并发送消息
- **THEN** 运行按当前草稿配置快照执行，mode 为 playground

#### Scenario: 调试历史版本
- **WHEN** 用户在对话弹窗选择非生产版本（如 v1，当前生产为 v2）并发送消息
- **THEN** 运行按 v1 配置执行，mode 为 playground
