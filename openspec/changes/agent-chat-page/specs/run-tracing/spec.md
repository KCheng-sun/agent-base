# Spec Delta

## MODIFIED Requirements

### Requirement: 运行列表指标
运行列表页 SHALL 按智能体展示：成功率、平均步数、平均 token、p95 延迟；指标 MUST 只统计 mode 为 api 或 chat 的运行（都是正式版本的真实使用）。

#### Scenario: 指标排除 playground
- **WHEN** 某智能体有 10 次 api 运行全部成功，5 次 playground 运行全部失败
- **THEN** 列表显示成功率为 100%

#### Scenario: 指标包含聊天页运行
- **WHEN** 某智能体有 10 次 api 运行全部成功，2 次 chat 运行其中 1 次失败
- **THEN** 列表显示成功率为 11 / 12
