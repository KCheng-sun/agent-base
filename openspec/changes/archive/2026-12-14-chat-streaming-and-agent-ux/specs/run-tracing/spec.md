# Spec Delta

## MODIFIED Requirements

### Requirement: 步骤记录
系统 MUST 为运行的每一步记录：类型（model_call、tool_call、tool_result、final）、起止时间、耗时、输入、输出、错误（如有）；模型调用 MUST 记录 token 用量与模型名，且模型返回思考内容时 MUST 在 `model_call` 的输出中持久化 `reasoning` 文本。

#### Scenario: 查看完整运行
- **WHEN** 用户打开一次成功运行的详情
- **THEN** 按时间顺序看到每一步的类型、耗时、输入输出，模型调用步骤还显示 token 用量和模型名

#### Scenario: 记录并展示推理模型的思考内容
- **WHEN** 模型在响应中返回思考文本（如 `reasoning_content` 或 thinking block）
- **THEN** 该步 `model_call` 的输出中保存 `reasoning` 字段，运行详情页展开该步可查看完整思考内容
