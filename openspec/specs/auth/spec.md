# auth Specification

## Purpose

让平台用户用邮箱密码登录并按 admin / member 两种角色限制敏感操作；除登录、健康检查和带 Agent API key 的外部接口外，所有页面与内部接口都要求登录。

## Requirements

### Requirement: 邮箱密码登录
系统 SHALL 提供邮箱 + 密码的登录方式并维持登录会话；密码 MUST 以不可逆形式存储。

#### Scenario: 正确凭证登录
- **WHEN** 用户输入已注册的邮箱和正确密码
- **THEN** 登录成功并跳转到智能体列表页

#### Scenario: 错误密码
- **WHEN** 用户输入已注册的邮箱和错误密码
- **THEN** 登录被拒绝，页面提示"邮箱或密码错误"，不透露是哪一项错误

### Requirement: 未登录访问被拦截
系统 SHALL 对所有页面和内部接口要求有效登录会话；仅登录接口、健康检查和带 Agent API key 的外部接口例外。

#### Scenario: 未登录打开页面
- **WHEN** 未登录用户访问任意页面
- **THEN** 被重定向到登录页

#### Scenario: 未登录调用内部接口
- **WHEN** 未带会话的请求访问任意内部接口
- **THEN** 返回 401

### Requirement: 角色与权限边界
系统 SHALL 支持两种角色 admin 与 member；只有 admin 可以管理用户和配置模型供应商（含密钥），其余功能两种角色都可使用。

#### Scenario: member 访问模型供应商配置
- **WHEN** member 角色尝试打开模型供应商配置页或提交其修改
- **THEN** 被拒绝并提示需要 admin 权限

#### Scenario: member 管理智能体与工具
- **WHEN** member 角色创建、编辑、发布智能体，或注册工具
- **THEN** 操作成功

### Requirement: 首个管理员与用户管理
系统 SHALL 在没有任何用户时允许创建首个 admin 账号；一旦存在用户，创建用户 MUST 仅限 admin。

#### Scenario: 空库首次启动
- **WHEN** 系统中没有任何用户时打开登录页
- **THEN** 页面提供"创建首个管理员"的入口，创建后该用户为 admin

#### Scenario: 已有用户后创建用户
- **WHEN** 系统中已有用户时，非 admin 尝试创建用户
- **THEN** 被拒绝
