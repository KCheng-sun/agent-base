# run-fork Specification

## Purpose

节点重跑：从某次运行的模型或工具节点派生一条调试运行，重放之前的步骤重建上下文后重走后续任务，用于定位问题；原运行保持不变。

## Requirements

### Requirement: 从节点派生运行
系统 SHALL 允许用户对运行的任一 `model_call` 或 `tool_call` 步骤发起「从此处重跑」：创建一条新运行，`mode = playground`、不关联会话、复制源运行的智能体版本 / 快照 / 输入 / 策略，并记录派生来源运行与步骤序号；新运行的消息历史 MUST 等于源运行在该步骤之前的状态。

#### Scenario: 从工具节点重跑
- **WHEN** 用户在第 4 步（tool_call）点击「从此处重跑」
- **THEN** 新运行从「已请求该工具、尚无结果」的状态开始，重新执行该工具并继续后续模型调用

#### Scenario: 从模型节点重跑
- **WHEN** 用户在第 3 步（model_call）点击「从此处重跑」
- **THEN** 新运行不包含第 3 步的模型输出，重新请求模型

#### Scenario: 不允许的节点
- **WHEN** 用户对 tool_result 或 final 步骤发起重跑
- **THEN** 请求被拒绝（400），提示只能从模型或工具调用节点重跑

#### Scenario: 原运行不变
- **WHEN** 派生运行创建并执行完成
- **THEN** 源运行的状态、步骤、输出不变，其详情页显示「派生运行」链接；派生运行详情显示「派生自运行 X 第 N 步」

### Requirement: 派生运行不计入指标
派生运行 MUST 以 `mode = playground` 执行，不进入会话历史，不计入运行列表指标。

#### Scenario: 指标与历史
- **WHEN** 派生运行成功结束
- **THEN** 运行列表指标不变，源运行所在会话的后续运行历史不包含派生运行

### Requirement: 敏感工具重新审批
派生运行中重新执行的 sensitive 工具 MUST 重新经过审批。

#### Scenario: 重跑到敏感工具
- **WHEN** 从一个 sensitive 工具的 tool_call 节点派生
- **THEN** 派生运行进入 waiting_approval，等待用户批准
