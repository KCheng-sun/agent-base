# self-hosted-deployment Specification

## Purpose

一条命令在单机启动全部组件并通过健康检查；首次启动自动种入示例工具与示例智能体，让用户配置好模型密钥后十分钟内跑通第一次运行。

## Requirements

### Requirement: 一键启动
系统 SHALL 提供容器编排配置，一条命令启动全部组件；每个组件 SHALL 有健康检查，依赖方在被依赖组件就绪后才启动。

#### Scenario: 首次启动
- **WHEN** 在装有 Docker 与 Compose 的机器上执行启动命令
- **THEN** 全部组件达到健康状态，登录页可访问

#### Scenario: 数据库未就绪
- **WHEN** 数据库尚未通过健康检查
- **THEN** web 与 worker 不启动，待数据库就绪后自动启动

### Requirement: 环境变量配置
数据库连接、OTLP 导出端点与认证、密钥加密主密钥，以及 worker 的评审扫描间隔（默认 15 秒）与告警扫描间隔（默认 60 秒）SHALL 通过环境变量配置；主密钥未设置时 web 与 worker MUST 拒绝启动并给出明确提示。

#### Scenario: 缺少主密钥
- **WHEN** 启动时未提供密钥加密主密钥
- **THEN** 启动失败，日志明确提示缺少该变量

#### Scenario: 扫描间隔可配置
- **WHEN** 在环境变量中设置 `EVAL_POLL_INTERVAL_MS` 与 `ALERT_POLL_INTERVAL_MS`
- **THEN** worker 按配置的间隔分别执行评审扫描与告警扫描

### Requirement: 数据库迁移
服务启动时 SHALL 自动把数据库 schema 迁移到最新版本；迁移失败 MUST 阻止启动。

#### Scenario: 升级启动
- **WHEN** 用新版本镜像启动而数据库是旧 schema
- **THEN** 自动应用迁移后正常启动

### Requirement: 首启种子数据
首次启动时系统 SHALL 幂等地种入：一个可用的内置示例工具源（含至少两个工具，其中一个标记 sensitive）与一个挂载它的示例智能体草稿。

#### Scenario: 首次启动后登录
- **WHEN** 首次启动完成并创建管理员登录
- **THEN** 工具库中存在示例工具源及其工具，智能体列表中存在示例智能体草稿

#### Scenario: 不重复种入
- **WHEN** 已有数据的部署重启
- **THEN** 不产生重复的示例工具与智能体

### Requirement: 离线可用
除用户自行配置的模型供应商与工具地址外，平台自身组件 MUST 不依赖外部网络服务。

#### Scenario: 内网部署
- **WHEN** 在只能访问内网模型服务的环境部署
- **THEN** 平台全部功能可用，trace 导出到本地 Phoenix（页面默认不开放，取消 compose 里 ports 的注释后可在本机查看）
