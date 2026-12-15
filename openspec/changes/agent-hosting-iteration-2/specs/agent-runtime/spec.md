# Spec Delta

## MODIFIED Requirements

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
