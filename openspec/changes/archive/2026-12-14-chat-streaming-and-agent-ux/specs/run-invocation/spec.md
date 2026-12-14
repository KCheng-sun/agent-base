# Spec Delta

## MODIFIED Requirements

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

### Requirement: Playground 发起运行
系统 SHALL 允许登录用户在智能体对话弹窗中选择该智能体的草稿或任一已发布版本发起调试运行；选择草稿或非生产版本时运行的 mode MUST 为 playground，不计入生产指标。

#### Scenario: 调试草稿
- **WHEN** 用户在对话弹窗选择「草稿」并发送消息
- **THEN** 运行按当前草稿配置快照执行，mode 为 playground

#### Scenario: 调试历史版本
- **WHEN** 用户在对话弹窗选择非生产版本（如 v1，当前生产为 v2）并发送消息
- **THEN** 运行按 v1 配置执行，mode 为 playground

## REMOVED Requirements

### Requirement: Playground 流式展示
**Reason**: 独立 Playground 页面已移除，调试与生产对话统一复用同一套对话工作区组件，避免重复维护两套界面。
**Migration**: 在智能体卡片打开对话弹窗并切换到「草稿」或目标版本，流式正文、思考过程与步骤面板由 `agent-chat` 能力统一承载。

### Requirement: Playground 会话
**Reason**: 独立 Playground 页面已移除。
**Migration**: 调试会话与正式对话会话统一由 `chat-sessions` 能力管理，可在对话弹窗左侧历史栏与后台「会话记录」页查看、切换与新建。
