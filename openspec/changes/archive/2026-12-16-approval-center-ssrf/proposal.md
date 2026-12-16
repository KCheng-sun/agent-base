# Proposal

## Why

平台设计把「人工介入」定义为阶段 3 的收口：审批列表页、超时策略、通知。现在敏感工具的审批只能在单条运行详情页或对话卡片里处理——没有总览，等待审批的运行会无声无息地挂着；进入等待审批不触发任何通知；审批永远不会超时。同时平台对外发出的四类请求地址（模型供应商、MCP 源、HTTP 工具、告警 webhook）没有任何校验，登录用户可以把它们指向内网或本机（SSRF），这是自托管部署最直接的安全洞。迭代 4 把这两件事一起收口。

## What Changes

- **审批中心页** `/approvals`：跨运行（含子运行）的待审批列表，显示智能体、工具与参数摘要、等待时长、来源；就地「批准 / 拒绝」，可跳转运行详情；服务端分页。侧栏新增「审批」入口并带待审批数量角标。
- **审批超时策略**：运行策略新增 `approvalTimeoutMinutes`（默认 60，`null` = 不限）；worker 每分钟扫描，超时的 `waiting_approval` 运行自动以「审批超时」失败结束。
- **等待审批通知**：告警规则新增指标「待审批运行数」——任一待审批运行存在时按规则通知一次，处理完后再出现时再通知；复用现有 webhook 通道与去重语义。
- **出站地址校验（SSRF 防护）**：模型供应商 `baseUrl`、MCP 源 `url`、HTTP 工具 `url`、告警 `webhookUrl` 在新建 / 编辑时必须通过校验：只允许 `http(s)`，解析后的 IP 不得是私网 / 回环 / 链路本地 / 云元数据地址，主机名不得是 `localhost` / `.local` / `.internal`；内网合法目标通过环境变量 `OUTBOUND_ALLOW_PRIVATE_HOSTS` 放行（compose 默认放行示例 MCP 主机名）。
- 顺带：`followRun` 断流重连补单测；清理服务层里不可达的「请先登录」分支。
- **BREAKING**（行为层面）：部署后，策略里未显式配置 `approvalTimeoutMinutes` 的既有智能体按默认 60 分钟生效，已挂起超过 60 分钟的待审批运行会在首轮扫描被自动拒绝；不希望如此的部署需在升级前把策略改为不限。四类地址若已有指向内网的存量配置，**不会被追溯**，但再次编辑保存时必须通过校验或加入放行名单。

## Capabilities

### New Capabilities

- `outbound-security`: 平台对外发起请求的地址校验规则（协议、解析后 IP 范围、主机名黑名单、放行名单）及其覆盖的配置入口。

### Modified Capabilities

- `run-approvals`: 新增「审批中心」与「审批超时策略」两条需求；超时拒绝的失败原因有用户可读文案。
- `agents`: 「运行策略默认值」增加 `approvalTimeoutMinutes` 默认 60、可设为不限。
- `alerting`: 「告警规则」「周期扫描与去重触发」增加指标「待审批运行数」及其阈值语义（待审批条数 > 阈值即越界，不看时间窗）。
- `ui-app-shell`: 「侧边栏导航」加入「审批」入口（带待审批数角标），并修正清单为当前实际栏目（评测、告警此前未写入规格）。

## Impact

- `packages/core`：`runPolicySchema` 新字段；`alert.ts` 新指标与阈值校验、通知文案；新增 `outbound-url.ts`（纯函数校验）。
- `packages/db`：迁移放宽 `alert_rules_metric_check` 以容纳新指标。
- `apps/worker`：新增审批超时扫描（`approval-timeout-scanner.ts`）与定时器；`alert-scanner.ts` 计算新指标。
- `apps/web`：新页面 `/approvals`（服务端查询 + 分页 + 批准 / 拒绝复用现有接口）、`nav-links` 角标、智能体表单新字段、告警表单新指标、四处地址校验接入、失败原因文案映射；`.env.example` / `compose.yaml` 新增 `OUTBOUND_ALLOW_PRIVATE_HOSTS`。
- 测试：core（策略 schema、告警文案 / 阈值、地址校验）、db（迁移约束）、worker（超时扫描、新指标扫描）、web（审批页、表单、校验、`followRun` 重连）、e2e（审批页 + 侧栏 + a11y 页面清单）。
- 不新增 npm 依赖。
