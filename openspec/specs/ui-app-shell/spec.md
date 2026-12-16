# ui-app-shell Specification

## Purpose

定义登录后后台的外壳：导航的位置、分组与角色可见性，每页统一的页头与主操作位置，以及登录页的基本布局，使用户在任何页面都知道自己在哪、能做什么。

## Requirements

### Requirement: 侧边栏导航
后台 SHALL 使用侧边栏导航，分为两组：「智能体、会话记录、运行记录、评测、告警、审批」与「资源与配置：Skill 库、工具库、模型供应商」；「工具库」「模型供应商」MUST 仅对 admin 显示，「Skill 库」对所有登录用户可见，分组标题在组内至少有一项可见时显示；「审批」入口在存在待审批运行时 SHALL 显示数量角标。访问旧地址 `/playground` MUST 重定向至 `/agents`。

#### Scenario: 普通成员
- **WHEN** member 登录后打开任意后台页面
- **THEN** 侧边栏显示第一组六项「智能体、会话记录、运行记录、评测、告警、审批」，以及「资源与配置」组里只有「Skill 库」一项

#### Scenario: 管理员
- **WHEN** admin 登录后打开任意后台页面
- **THEN** 侧边栏显示两组共九项：第一组六项与「资源与配置」组的「Skill 库、工具库、模型供应商」

#### Scenario: 访问旧 Playground 地址
- **WHEN** 已登录用户直接访问 `/playground`
- **THEN** 页面重定向到 `/agents`

#### Scenario: 待审批角标
- **WHEN** 存在 2 条 waiting_approval 运行
- **THEN** 「审批」入口显示角标「2」；全部处理后角标消失

### Requirement: 当前栏目高亮
当前栏目（含其详情页）SHALL 有可见的高亮状态，并以 `aria-current="page"` 标明。

#### Scenario: 详情页
- **WHEN** 打开智能体详情页 `/agents/{id}`
- **THEN** 侧边栏「智能体」高亮且带 `aria-current="page"`

### Requirement: 统一页头
每个后台页面 SHALL 有统一页头：左侧为页面标题与可选的一行说明，右侧为该页的主操作按钮；页面内容位于页头下方。

#### Scenario: 智能体列表
- **WHEN** 打开智能体列表页
- **THEN** 「智能体」标题与「新建智能体」按钮位于同一行，分列左右

### Requirement: 登录页布局
登录页 SHALL 显示产品名，并使表单卡片与背景在视觉上可区分。

#### Scenario: 打开登录页
- **WHEN** 打开 `/login`
- **THEN** 页面显示产品名，表单卡片与背景颜色不同
