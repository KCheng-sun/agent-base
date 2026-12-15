# Spec Delta

## MODIFIED Requirements

### Requirement: 环境变量配置
数据库连接、OTLP 导出端点与认证、密钥加密主密钥，以及 worker 的评审扫描间隔（默认 15 秒）与告警扫描间隔（默认 60 秒）SHALL 通过环境变量配置；主密钥未设置时 web 与 worker MUST 拒绝启动并给出明确提示。

#### Scenario: 缺少主密钥
- **WHEN** 启动时未提供密钥加密主密钥
- **THEN** 启动失败，日志明确提示缺少该变量

#### Scenario: 扫描间隔可配置
- **WHEN** 在环境变量中设置 `EVAL_POLL_INTERVAL_MS` 与 `ALERT_POLL_INTERVAL_MS`
- **THEN** worker 按配置的间隔分别执行评审扫描与告警扫描
