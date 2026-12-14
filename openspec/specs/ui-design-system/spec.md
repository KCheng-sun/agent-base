# ui-design-system Specification

## Purpose

约束后台页面的视觉呈现：颜色令牌、表面分层、语义色、标题层级、枚举文案，以及列表与表单的呈现形式，使各页面在没有专职设计的情况下仍然一致。

## Requirements

### Requirement: 颜色只取自语义令牌
后台页面与组件 SHALL 只通过全局语义令牌取色（主色、成功、警告、信息、危险、弱化文字、边框等）；界面代码 MUST NOT 使用调色板裸色类（如 `bg-white`、`text-blue-600`）或内联颜色值。

#### Scenario: 源码扫描
- **WHEN** 扫描 `apps/web/src` 下的页面与组件源码
- **THEN** 不存在调色板裸色类与内联颜色值

### Requirement: 表面分层
页面底色与卡片底色 SHALL 使用不同的令牌值，卡片不依赖边框即可与页面区分。

#### Scenario: 卡片可辨
- **WHEN** 打开含卡片的页面（如登录页、智能体列表）
- **THEN** 卡片底色与页面底色不同

### Requirement: 状态使用语义色
状态与类型标签 SHALL 带语义色：成功、已发布为成功色，失败为危险色，进行中为信息色，待审批与草稿为警告色或中性色。主按钮、链接与焦点环 SHALL 使用主色而非近黑色。

#### Scenario: 运行状态各不相同
- **WHEN** 运行记录中同时存在 succeeded、failed、running、waiting_approval 的运行
- **THEN** 四种状态标签的颜色互不相同，分别对应成功、危险、信息、警告

### Requirement: 统一控件外观
下拉选择、复选、开关等输入控件 SHALL 与文本框保持一致的外观、尺寸和键盘操作方式，MUST NOT 使用浏览器原生控件；日期输入框除外。

#### Scenario: 源码扫描
- **WHEN** 扫描 `apps/web/src` 下的页面与组件源码
- **THEN** 不存在原生 `<select>` 与 `<input type="checkbox">`

### Requirement: 标题层级
每个后台页面 SHALL 恰有一个页面标题，页内分区使用次级标题，同级标题的字号与字重全站一致。

#### Scenario: 页面标题唯一
- **WHEN** 打开任意后台页面
- **THEN** 一级标题恰有一个，分区标题均为二级标题

### Requirement: 枚举值的展示文案
界面展示的枚举值 SHALL 为中文或规范化的产品名，MUST NOT 直接显示内部标识符；映射表中没有的取值原样显示。

#### Scenario: 供应商类型
- **WHEN** 已有类型为 openai-compatible 的供应商
- **THEN** 页面显示「OpenAI 兼容」

#### Scenario: 未登记取值
- **WHEN** 出现映射表中没有的枚举取值
- **THEN** 原样显示该取值，页面不报错

### Requirement: 列表以表格呈现
运行记录、工具、MCP 源、模型供应商、Skill 的多条记录 SHALL 以表格呈现，每行可达其详情或操作。

#### Scenario: 工具列表
- **WHEN** 工具库中存在多个工具
- **THEN** 以表格逐行显示名称、类型、描述、来源与敏感开关

### Requirement: 智能体以卡片网格呈现
智能体 SHALL 以等宽卡片网格呈现，窄屏自动折为单列。

#### Scenario: 多个智能体
- **WHEN** 列表中有多于三个智能体
- **THEN** 卡片等宽并排成网格，视口为 390px 宽时每行一张

### Requirement: 表单栅格
表单 SHALL 使用统一的两栏栅格，同一行内字段的标签上下对齐；长文本字段（提示词、Schema、Skill 正文）独占整行。

#### Scenario: 两栏对齐
- **WHEN** 打开注册 HTTP 工具表单
- **THEN** 左右两栏的字段标签位于同一水平线，长文本字段占满整行
