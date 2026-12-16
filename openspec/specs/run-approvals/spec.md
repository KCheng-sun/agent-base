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

### Requirement: 审批中心
系统 SHALL 提供「审批」页面，分为「待审批」「已处理」两个页签。「待审批」列出全部处于 waiting_approval 的运行（含子运行），按等待时间从长到短排列；每行 SHALL 显示智能体、待批准的工具名（多个用「、」连接）、参数摘要、等待时长、来源（API 调用 / 调试 / 对话 / 评测，子运行另标注「子运行」），并提供「批准」「拒绝」与跳转运行详情的入口；列表 SHALL 服务端分页；没有待审批运行时 SHALL 显示空状态。「已处理」SHALL 按决定时间从新到旧列出审批记录，每行显示决定时间、智能体、工具名、决定、操作人（超时自动拒绝显示「超时自动拒绝」）、等待时长，提供跳转运行详情的入口，服务端分页，不提供任何修改操作；没有记录时 SHALL 显示空状态。侧边栏「审批」入口 SHALL 显示当前待审批数量，数量为 0 时不显示角标。

#### Scenario: 列表与就地处理
- **WHEN** 有两条运行处于 waiting_approval，其中一条是子运行
- **THEN** 审批页列出两行，子运行那行带「子运行」标注；点其中一行「批准」后该行消失、侧栏角标减一

#### Scenario: 空状态
- **WHEN** 没有待审批运行
- **THEN** 页面显示「暂无待审批的运行」，侧栏「审批」入口无角标

#### Scenario: 重复处理
- **WHEN** 两个用户先后对同一条待审批运行点击「批准」
- **THEN** 第二次操作提示运行已不在等待状态，列表刷新后不再出现该行

#### Scenario: 已处理页签
- **WHEN** 用户 A 批准了一条运行、用户 B 拒绝了另一条、还有一条超时自动拒绝，之后打开「已处理」页签
- **THEN** 按决定时间从新到旧列出三条记录，分别显示「已批准」/ A、「已拒绝」/ B、「超时自动拒绝」，带智能体、工具名与等待时长；点任一行可进入对应运行详情；页面上不存在任何修改操作

#### Scenario: 已处理空状态
- **WHEN** 系统尚无任何审批记录
- **THEN** 「已处理」页签显示「暂无审批记录」

### Requirement: 审批超时策略
运行策略 SHALL 包含审批超时时长（分钟，默认 60，可设为不限）；运行进入 waiting_approval 起超过该时长仍未被处理时，系统 MUST 自动拒绝：运行终止为 failed、原因 approval_timeout、界面显示「审批超时，已自动拒绝」，待批准工具 MUST NOT 被调用；时长为不限时 MUST NOT 自动拒绝。

#### Scenario: 超时自动拒绝
- **WHEN** 运行策略审批超时为 60 分钟，一条运行等待审批已超过 60 分钟
- **THEN** 运行状态为 failed、原因 approval_timeout，待批准工具未被调用，运行详情显示「审批超时，已自动拒绝」

#### Scenario: 不限
- **WHEN** 运行策略审批超时设为不限
- **THEN** 无论等待多久都不会自动拒绝

#### Scenario: 超时后批准无效
- **WHEN** 运行已因超时失败，用户再提交批准
- **THEN** 返回 409，运行状态不变

### Requirement: 审批留痕
每一次审批结果（批准、拒绝、超时自动拒绝）SHALL 写入一条审批记录，包含：所属运行与步骤、决定、操作人（超时自动拒绝没有操作人）、决定时间、待批准的工具名与参数、开始等待的时间；运行被批准后继续执行或被拒绝后终止的行为 MUST 与未记录时一致。审批记录写入后 MUST NOT 被修改或删除，系统 MUST NOT 提供修改或删除审批记录的接口。

#### Scenario: 批准留痕
- **WHEN** 用户 A 对一条等待批准 `refund_api(amount=200)` 已 5 分钟的运行点击「批准」
- **THEN** 产生一条决定为「已批准」的审批记录，操作人为 A，决定时间为点击时刻，记录待批准工具 `refund_api` 及参数 `amount=200`，开始等待时间为 5 分钟前；运行继续执行

#### Scenario: 拒绝留痕
- **WHEN** 用户 B 对一条等待批准的运行点击「拒绝」
- **THEN** 产生一条决定为「已拒绝」的审批记录，操作人为 B；运行终止为 failed / approval_rejected

#### Scenario: 超时留痕
- **WHEN** 一条等待审批的运行超过策略时长被自动拒绝
- **THEN** 产生一条决定为「超时自动拒绝」的审批记录，没有操作人；运行终止为 failed / approval_timeout

#### Scenario: 冲突操作不留痕
- **WHEN** 两个用户先后对同一条待审批运行点击「批准」，第二次返回 409
- **THEN** 只有第一条操作产生一条审批记录，操作人为第一个用户

#### Scenario: 记录不可修改
- **WHEN** 任意用户（含 admin）尝试修改或删除一条已有审批记录
- **THEN** 系统没有可用于此的操作接口，记录内容保持不变
