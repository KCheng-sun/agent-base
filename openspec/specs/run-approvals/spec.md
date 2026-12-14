# run-approvals Specification

## Purpose

敏感工具的安全闸：调用前暂停运行等待人工批准并释放执行资源；批准后从中断处继续，拒绝则运行终止。阶段 1 提供最小接口与运行详情页操作。

## Requirements

### Requirement: 敏感工具调用前暂停
当模型请求调用 sensitive 工具时，系统 MUST 在执行前把运行置为 waiting_approval，记录待批准的工具名与参数，并释放执行资源；该工具 MUST NOT 被调用。

#### Scenario: 触发暂停
- **WHEN** 模型请求调用 sensitive 工具 refund_api，参数 amount=200
- **THEN** 运行状态变为 waiting_approval，工具未被调用，运行记录中可见待批准项 refund_api(amount=200)

#### Scenario: 非敏感工具不暂停
- **WHEN** 模型请求调用非 sensitive 工具 order_lookup
- **THEN** 直接执行，运行状态保持 running

### Requirement: 批准
登录用户 SHALL 可以批准一个 waiting_approval 的运行；批准后运行 MUST 回到队列并从中断处继续，该工具 MUST 以原参数被调用且只调用一次。

#### Scenario: 批准后继续
- **WHEN** 用户对等待批准 refund_api 的运行点击批准
- **THEN** 运行回到 running，refund_api 以 amount=200 被调用一次，随后继续循环直到结束

#### Scenario: 批准前工具未执行
- **WHEN** 运行处于 waiting_approval 时查看步骤记录
- **THEN** 没有该工具的 tool_result

### Requirement: 拒绝
登录用户 SHALL 可以拒绝一个 waiting_approval 的运行；拒绝后运行 MUST 终止为 failed，原因 approval_rejected，并记录被拒绝的工具名。

#### Scenario: 拒绝
- **WHEN** 用户点击拒绝
- **THEN** 运行状态为 failed，原因 approval_rejected，工具未被调用

### Requirement: 非等待状态不可操作
批准或拒绝 MUST 只对 waiting_approval 状态的运行有效；对其他状态的运行返回冲突错误且不改变运行。

#### Scenario: 重复批准
- **WHEN** 用户对已经是 running 的运行再次提交批准
- **THEN** 返回 409，运行不受影响

### Requirement: 运行详情页展示
运行详情页 SHALL 在运行处于 waiting_approval 时显示待批准的工具名、参数，以及批准 / 拒绝按钮。

#### Scenario: 页面操作
- **WHEN** 用户打开一个 waiting_approval 的运行详情
- **THEN** 看到工具名、参数和两个按钮，点击后页面状态更新
