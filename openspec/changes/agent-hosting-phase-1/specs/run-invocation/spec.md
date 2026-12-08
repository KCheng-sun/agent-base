# Spec Delta

## Purpose

运行的两种入口：外部系统用 Agent API key 异步发起运行并通过 SSE 消费步骤与文本增量；团队在 Playground 里以草稿或任一版本对话调试，带多轮会话。

## ADDED Requirements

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
系统 SHALL 为运行提供 SSE 事件流，事件包含：状态变化、步骤事件（model_call、tool_call、tool_result、final）、文本增量；流在运行进入终态后结束。

#### Scenario: 消费完整运行
- **WHEN** 客户端订阅一个尚未开始的运行
- **THEN** 依次收到状态与步骤事件、文本增量，收到终态事件后流关闭

#### Scenario: 订阅已结束的运行
- **WHEN** 客户端订阅一个已结束的运行
- **THEN** 立即收到终态事件，流关闭

### Requirement: 会话
带 session_id 的运行 SHALL 把输入与最终输出追加到该会话历史，后续同会话的运行 MUST 带上历史消息；session_id 不存在时 SHALL 创建新会话。

#### Scenario: 多轮对话
- **WHEN** 同一 session_id 先问"我叫小明"再问"我叫什么"
- **THEN** 第二次运行的模型请求包含第一轮的输入与输出

### Requirement: Playground 发起运行
Playground SHALL 允许登录用户选择智能体的草稿或任一已发布版本，输入消息发起运行；运行 mode 为 playground。

#### Scenario: 调试草稿
- **WHEN** 用户在 Playground 选"草稿"并发送消息
- **THEN** 运行按当前草稿配置执行，mode 为 playground

### Requirement: Playground 流式展示
Playground SHALL 实时展示文本增量，并以折叠项展示步骤事件（工具调用与结果）。

#### Scenario: 流式输出
- **WHEN** 运行产生文本增量
- **THEN** 对话框逐步显示文本，工具调用以折叠项出现在回复下方

### Requirement: Playground 会话
Playground 的对话 SHALL 维持同一会话历史；用户可新建会话清空上下文。

#### Scenario: 新建会话
- **WHEN** 用户点击"新对话"
- **THEN** 后续消息不带之前的会话历史
