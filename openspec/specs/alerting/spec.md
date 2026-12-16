# alerting Specification

## Purpose

告警：按时间窗监控智能体或全平台的错误率、p95 延迟与 judge 均分变化，越过阈值时通过 webhook 通知，并保留触发历史。

## Requirements

### Requirement: 告警规则
系统 SHALL 允许登录用户创建、编辑、启停告警规则；规则 MUST 包含名称、作用范围（某智能体或全平台）、时间窗（分钟）、指标、阈值、webhook 类型（slack / wecom / dingtalk）与地址。指标为 error_rate / p95_latency / judge_score_drop 时口径与运行列表一致，只统计顶层 `api / chat` 运行；指标 approval_waiting（待审批运行数）= 处于 waiting_approval 的运行条数（按作用范围统计，含子运行），阈值 MUST 为不小于 0 的整数，待审批条数大于阈值即越界，不看时间窗。

#### Scenario: 新建规则
- **WHEN** 用户新建规则「错误率 > 0.2，窗口 60 分钟，Slack webhook」并启用
- **THEN** 规则出现在告警页的规则表中，状态为启用

#### Scenario: 非法阈值
- **WHEN** 用户提交的阈值不在该指标的合法区间（如错误率阈值 1.5，或待审批运行数阈值 -1 / 0.5）
- **THEN** 表单就地显示错误，规则不创建

#### Scenario: 新建待审批规则
- **WHEN** 用户新建规则「待审批运行数 > 0，企微 webhook」并启用
- **THEN** 规则出现在规则表中，指标显示为「待审批运行数」

### Requirement: 周期扫描与去重触发
worker MUST 每个扫描周期对每条启用的规则计算指标（error_rate / p95_latency / judge_score_drop 按当前窗口与上一窗口；approval_waiting 为当前待审批条数）；首次越过阈值时发送通知并记录事件，持续越界期间 MUST NOT 重复发送；指标回到正常后规则重新武装；窗口内没有样本时 MUST NOT 触发。

#### Scenario: 进入违规触发一次
- **WHEN** 当前窗口错误率从 0.1 升到 0.3（阈值 0.2）并在随后几个周期保持 0.3
- **THEN** 只发送一次通知、记录一条事件

#### Scenario: 恢复后再次违规
- **WHEN** 错误率回落到 0.1 后又升到 0.3
- **THEN** 再次发送一次通知并记录第二条事件

#### Scenario: judge 均分环比下降
- **WHEN** 规则指标为 judge_score_drop、阈值 0.5，上一窗口均分 4.2、当前窗口 3.5
- **THEN** 规则触发，事件记录下降幅度 0.7

#### Scenario: 没有样本
- **WHEN** 当前窗口内没有任何终态运行
- **THEN** 不触发

#### Scenario: 待审批通知一次
- **WHEN** 规则指标为 approval_waiting、阈值 0，一条运行进入 waiting_approval 并持续多个扫描周期
- **THEN** 第一个周期发送一次含智能体与工具名的通知并记录事件，之后不再重复；该运行被处理后又出现新的待审批运行时再次通知

### Requirement: webhook 通知
系统 SHALL 按 webhook 类型发送通知：Slack 为 `{"text": "…"}`，企微与钉钉为 `{"msgtype":"text","text":{"content":"…"}}`；内容 MUST 包含规则名、指标、当前值、阈值、窗口与时间；发送失败 MUST 记录在事件中且不影响后续扫描。

#### Scenario: 发送成功
- **WHEN** 规则触发且 webhook 返回 2xx
- **THEN** 事件记录为已通知

#### Scenario: 发送失败
- **WHEN** webhook 超时或返回非 2xx
- **THEN** 事件记录为通知失败并附原因，下一个周期继续扫描

### Requirement: 触发历史与测试通知
告警页 SHALL 展示最近的触发事件（规则、指标、值、时间、通知结果）；用户 SHALL 可以对任一规则发送测试通知，结果以 toast 反馈。

#### Scenario: 测试通知成功
- **WHEN** 用户对规则点击「发送测试通知」且 webhook 返回 2xx
- **THEN** toast 显示已发送

#### Scenario: 测试通知失败
- **WHEN** webhook 返回 500
- **THEN** toast 显示失败与服务端原因
