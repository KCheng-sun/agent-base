# Spec Delta

## MODIFIED Requirements

### Requirement: 运行 mode
每次运行 SHALL 带 mode（api、playground、evaluation、chat）；mode MUST 随运行记录持久化，供指标统计过滤。chat 表示登录用户在聊天页对生产版本发起的运行。

#### Scenario: Playground 运行
- **WHEN** 用户从 Playground 发起运行
- **THEN** 运行记录的 mode 为 playground

#### Scenario: 聊天页运行
- **WHEN** 登录用户在智能体聊天页发送消息
- **THEN** 运行记录的 mode 为 chat，并绑定发起时的生产版本
