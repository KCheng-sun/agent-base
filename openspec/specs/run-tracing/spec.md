# run-tracing Specification

## Purpose

每次运行的每一步都可回看：步骤、token 与耗时、错误；运行列表给出聚合指标；trace 同步导出到自托管 trace 后端（Arize Phoenix）供跨运行检索与成本统计。

## Requirements

### Requirement: 步骤记录
系统 MUST 为运行的每一步记录：类型（model_call、tool_call、tool_result、final）、起止时间、耗时、输入、输出、错误（如有）；模型调用 MUST 记录 token 用量与模型名，且模型返回思考内容时 MUST 在 `model_call` 的输出中持久化 `reasoning` 文本。

#### Scenario: 查看完整运行
- **WHEN** 用户打开一次成功运行的详情
- **THEN** 按时间顺序看到每一步的类型、耗时、输入输出，模型调用步骤还显示 token 用量和模型名

#### Scenario: 记录并展示推理模型的思考内容
- **WHEN** 模型在响应中返回思考文本（如 `reasoning_content` 或 thinking block）
- **THEN** 该步 `model_call` 的输出中保存 `reasoning` 字段，运行详情页展开该步可查看完整思考内容

### Requirement: 运行详情时间线
运行详情页 SHALL 以时间线展示步骤，每步可展开查看完整输入与输出。

#### Scenario: 展开步骤
- **WHEN** 用户点击某个 tool_result 步骤
- **THEN** 看到该工具调用的完整参数和返回内容

### Requirement: 运行列表指标
运行列表页 SHALL 按智能体展示：成功率、平均步数、平均 token、p95 延迟；指标 MUST 只统计 mode 为 api 或 chat 的运行（都是正式版本的真实使用）。

#### Scenario: 指标排除 playground
- **WHEN** 某智能体有 10 次 api 运行全部成功，5 次 playground 运行全部失败
- **THEN** 列表显示成功率为 100%

#### Scenario: 指标包含聊天页运行
- **WHEN** 某智能体有 10 次 api 运行全部成功，2 次 chat 运行其中 1 次失败
- **THEN** 列表显示成功率为 11 / 12

### Requirement: 失败原因
失败运行 MUST 记录失败原因（step_limit_exceeded、timeout、model_error、approval_rejected、budget_exceeded、repeated_tool_failures 之一）并在列表和详情可见。

#### Scenario: 查看失败原因
- **WHEN** 用户打开一个因超时失败的运行
- **THEN** 详情显示状态 failed 与原因 timeout

### Requirement: OTLP trace 导出
系统 SHALL 把每次运行作为一条 trace（trace id = run id 去掉连字符）经标准 OTLP/HTTP（protobuf）导出到端点 `OTLP_TRACES_ENDPOINT`（自托管默认 Arize Phoenix），包含每一步的 span 与 token 用量，并以资源属性标明 `service.name` 与 `openinference.project.name`。运行整体、步骤、工具执行与模型调用 span MUST 标注 OpenInference 的 `openinference.span.kind`，模型调用 span MUST 带模型名与 prompt / completion / total token 数；端点未配置或后端不可用时 MUST NOT 影响运行执行。

#### Scenario: 导出正常
- **WHEN** 一次运行完成且 trace 后端可用
- **THEN** 后端中可按 run id 检索到该 trace，模型调用、工具执行与步骤 span 都挂在运行 span 下

#### Scenario: 审批前后属于同一条 trace
- **WHEN** 运行因敏感工具等待审批，审批通过后 worker 再次领取并执行完成
- **THEN** 审批前后产生的 span 属于同一条 trace

#### Scenario: 后端不可用
- **WHEN** trace 后端宕机期间执行一次运行
- **THEN** 运行正常完成，平台日志记录导出失败

### Requirement: 运行检索
运行列表页 SHALL 支持按智能体、状态、mode、时间范围筛选。

#### Scenario: 筛选失败运行
- **WHEN** 用户选择状态 failed、最近 7 天
- **THEN** 只显示该时间范围内的失败运行
