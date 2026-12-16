# Spec Delta

## MODIFIED Requirements

### Requirement: 运行策略默认值
新建智能体的运行策略 SHALL 有默认值：maxSteps 20、timeoutMs 300000、perToolTimeoutMs 60000、maxRetries 3、tokenBudget 不限、approvalTimeoutMinutes 60（可改为不限）、fallbackModel 无。

#### Scenario: 新建智能体
- **WHEN** 用户创建智能体且不修改运行策略
- **THEN** 运行时按上述默认值执行
