# 自主规划型智能体托管平台 — 设计文档

日期：2026-12-08　状态：已批准

## 1. 意图与背景

团队希望用类似 Dify 的低代码方式配置「自主规划型」智能体：选模型、写基础提示词、挂载 tools 和 skills，发布即可使用。平台承担运行时稳定性、过程监测，并方便接入 LLM-as-Judge 等评测能力。从零开始的新项目，开源组件优先、可自托管、不绑定单一 Agent 构建框架。

一句话：**开发者定义能力边界，平台承担运行与观测责任。**

为什么：让不写代码（或只写很少代码）的人能快速搭出一个可靠运行的智能体；出了问题看得见、评得准、能介入、能回滚。

## 2. 目标 / 非目标 / 反目标

### 目标（按优先级）

1. **配置即运行**：10 分钟内从零配出一个能跑的智能体；首次启动自带一个示例智能体。
2. **运行可控**：步数、超时、token 预算、重试、模型备选，由平台强制，不依赖提示词约束。
3. **过程可见**：每次运行的每一步（模型调用、工具调用、工具结果、最终输出，含 token、耗时、错误）可回看。
4. **可评测**：离线用例集 + LLM-as-Judge 打分；按比例抽样生产流量在线打分。
5. **出事能处理**：指标告警；敏感工具调用前人工批准；版本一键回滚。
6. **自托管**：一份 `docker compose up` 起全部组件。

### 非目标（需求文档已明确）

- 以固定 Workflow 编排为主的可视化画布。
- 完全零运维的 SaaS 体验。
- 替代业务系统本身。

### 反目标（技术上做成了也算失败）

- 用户必须写代码才能建智能体。
- 「不绑定框架」最终变成绑死一家。
- trace 只记最终输出，看不到中间步骤。
- 人工介入做成「事后看日志」，而不是「事前拦住」。
- 为未来设想的适配器 / 插件层拖慢第一版。

## 3. 约束

- 从零开始：空目录，无存量智能体要迁移，无技术栈包袱。
- 只用可自托管的开源组件。
- 目标环境已确认：Node 26、pnpm 12、Docker 29 + Compose v5。
- **部署与用户模型（我的提议，用户未反对）**：单组织自托管，多用户，第一版不划分 workspace——所有登录用户看到所有智能体。
- **规模假设**：几十个智能体、每天数百到数千次运行、单机 Compose 部署。超出这个量级再谈分库、缓存、多副本。

## 4. 方案比较：「不绑定单一 Agent 框架」怎么落地

| 方案 | 做法 | 得到 | 代价 |
|---|---|---|---|
| **A. 自研轻量规划循环**（选定） | 平台自己拥有 `模型 → 选工具 → 拿结果 → 再想 → … → 结束` 的循环，底下只接模型 API（多厂商 SDK / OpenAI 兼容协议），不依赖任何编排框架 | trace、人工介入、重试、预算、超时全是原生能力；「不绑定」在真正重要的模型 API 层成立 | 流式、上下文窗口、并行工具调用要自己写稳；核心约一两千行 |
| B. 适配器 + 现有框架 | 定义 `AgentRuntime` 接口，第一个实现包 LangGraph / Mastra | 循环代码少，断点续跑和流式白送 | 适配器变成最小公倍数；框架升级都咬你；人工介入和 trace 深度取决于框架暴露了什么；实际永远只有一两个适配器 |
| C. 黑盒托管 + 协议 | 用户用任何框架写代码、打镜像、注册；平台管部署、调用、收 trace、评测（A2A / HTTP + OTel） | 最「不绑定」 | 与「快速上手搭建」矛盾：用户写代码而不是填配置；没有配置期的提示词 / 工具 / 技能编辑体验 |

**选 A。** 核心承诺是「平台承担运行与观测责任」，控制不了的东西负不了责。循环本身很小；「不绑定」真正需要成立的层是模型 API，那一层已商品化。C 可以日后作为「外部智能体」类型叠加在 A 之上，不碰核心。

## 5. 已定的「怎么做」

### 5.1 技术栈（我的决定，用户可否）

- **TypeScript 全栈**，pnpm workspace monorepo。运行时和页面一种语言，类型共享。
- **模型层：Vercel AI SDK**。它是模型 SDK 不是编排框架：多厂商、流式、tool calling、OpenTelemetry 遥测现成。动手前核实当前版本的多步 tool calling 与遥测 API。
- **Web + API：Next.js（App Router）**，API 走 Route Handlers（REST + SSE）。
- **运行执行器：独立进程 `worker`**，从 Postgres 队列领任务。循环是长任务，不能活在 Web 请求生命周期里。
- **数据库：Postgres 16**。配置、版本、运行、步骤、评测都在里面。**不引入 Redis**，队列用 Postgres。
- **观测与评测：Arize Phoenix**（自托管，OTLP/HTTP 接入，单容器 + 复用 Postgres），只负责 trace 存储、跨运行检索、成本统计和 trace UI（修订 2026-12-17：页面默认不对宿主机开放，只作为 worker 的导出目标；要看时取消 compose 里 ports 的注释按需打开）。打分逻辑在平台内实现（见 5.7），结果落 Postgres，可再同步为 trace 标注。只依赖 OTLP 标准契约，后端可换。（修订 2026-12-09：原选 Langfuse v2 无 OTLP 端点，v3 需 ClickHouse/Redis/MinIO，不符合最小部署。）
- **部署：docker compose**（postgres、phoenix、web、worker）。
- 为什么不 Python：评测不靠 Python 生态后，Python 的优势只剩模型生态，而 AI SDK 已覆盖；两种语言对小团队是净负担。

```
apps/web        Next.js：页面 + Route Handlers
apps/worker     领队列、跑循环、定时扫告警
packages/core   领域类型、配置 schema、运行循环、运行策略、judge
packages/db     Postgres schema 与查询
```

### 5.2 核心概念

| 概念 | 定义 |
|---|---|
| **Agent** | 一份可版本化的配置：模型、系统提示、挂载的 tools / skills、运行策略 |
| **AgentVersion** | 不可变快照 + 版本号。发布 = 生成版本并把 `production` 指针指向它；回滚 = 指回旧版本。快照**包含**所挂载工具的定义（名称、参数 schema、端点）和 skill 的**内容**，这样回滚才真正恢复行为；工具凭证和模型供应商配置按**引用**，轮换密钥不需要重新发布 |
| **ModelProvider** | 平台级配置（管理员维护）：类型（`openai-compatible` / `anthropic` / `openai`）、base URL、加密的 API key、模型列表。Agent 用 `provider/model` 字符串引用 |
| **Tool** | 平台级注册，Agent 挂载引用。两种来源：MCP server（HTTP / SSE 传输）或 HTTP 调用 + JSON Schema 参数。可标记 `sensitive`（调用前需人工批准）。工具凭证加密存在平台级配置里 |
| **Skill** | 平台级共享库里的 markdown 操作手册 + 可选附件；Agent 挂载引用，正文常驻注入系统提示。2026-12-14 增补：支持从 `.zip` 技能包导入并在独立页 `/skills/[id]` 编辑与管理附件；版本快照同时记录附件路径清单（不含二进制正文，附件按引用存库），挂载含附件 Skill 运行时系统提示披露附件清单并自动注入只读内置工具 `read_skill_attachment` 供模型按需读取文本附件 |
| **RunPolicy** | `maxSteps`、`timeoutMs`、`perToolTimeoutMs`、`maxRetries`、`tokenBudget`、`fallbackModel`、需批准的工具集合 |
| **Run** | 一次从输入到最终输出的完整循环；状态机：`queued → running → succeeded \| failed \| waiting_approval → running`。带 `mode`：`api \| playground \| evaluation \| chat`，**`api` 与 `chat` 计入生产指标与告警**（`chat` = 登录用户在「使用」聊天页发起，2026-12-09 修订） |
| **Step** | 运行中的一步：`model_call \| tool_call \| tool_result \| final`，含 tokens、latency、error |
| **Session** | 可选的多轮对话历史；Run 可归属某 Session |
| **Dataset / Case / Evaluation** | 用例集；用例（输入 + 期望 + 元数据）；对某版本的一次评测（逐用例分数 + judge 理由） |
| **AlertRule** | 窗口 + 指标 + 阈值 / 环比 → webhook / 邮件 |
| **Approval** | 敏感工具调用前的暂停点：待批 → 批准 / 拒绝 / 改参数后批准 |

### 5.3 运行循环（核心）

```
loop:
  step = model(messages, tools, skills)             → Step(model_call)
  if 无工具调用 → final                               → Step(final)；Run = succeeded
  for each 工具调用:
    if tool.sensitive → Run = waiting_approval
                       持久化全部状态；worker 释放此任务
      [恢复] 批准后由 worker 重新领取，从此处继续
    result = tool.execute(args)，带 perToolTimeout   → Step(tool_call / tool_result)
    追加到 messages
  if 步数 > maxSteps ‖ 预算耗尽 ‖ 超时 → Run = failed(reason)
```

**硬性要求：每一步之后把运行状态（messages、steps、状态）持久化到 Postgres。** 这是阶段 3 人工介入不需要重写循环的前提，阶段 1 就做。

错误处理：
- 模型 429 / 5xx：指数退避重试，不超过 `maxRetries`；仍失败试 `fallbackModel`；仍失败 `Run = failed`。
- 工具报错：记录 Step，把错误文本作为结果返回给模型，由模型决定重试或换路——这是「自主规划」的一部分，不直接失败运行；连续 3 次工具失败则终止。
- 上下文窗口：按模型的上下文上限截断最早的历史；~~摘要压缩不做~~（迭代 2 起改为装配阶段生成滚动摘要 + 不拆配对的安全截断，见 [迭代 2 设计](./2026-12-14-iteration-2-design.md) D9）。

并发：worker 同时处理的运行数可配置，默认 4。

超时：`timeoutMs` 只计实际执行时间，**不含 `waiting_approval` 的等待时长**。

### 5.4 配置与发布

- Agent 编辑页：模型、系统提示、tools（勾选）、skills（上传 / 编辑 markdown）、运行策略。
- 保存 = 草稿。「发布」= 不可变版本 + 版本号。「生产」指针始终指向某版本。
- **每个 Agent 一个稳定的 API key**（平台签发），调用默认打到生产版本，可带 `version` 参数钉住某版本；发布新版本不需要调用方换 key。鉴权比对哈希，原文以 `MASTER_KEY` 加密保存，登录后可在智能体卡片的「API key」弹窗里查看与重置（2026-12-12 增补）。
- 智能体列表卡片集中放「使用 / 调试」「发布」「API key」；编辑页只管草稿配置与版本回滚，不放发布、使用与 API key（2026-12-12 增补）。
- 对话弹窗：在列表卡片点「使用」（已发布，默认生产版本）或「调试」（草稿）弹出，弹窗顶栏可切换「生产版本 / 草稿 / 任一历史版本」来调试。选草稿或历史版本时运行 `mode = playground`，不计入正式指标。不再有独立的 Playground 页面（2026-12-12 增补，取代原「Playground：以草稿或任一已发布版本对话调试」）。
- 「使用」：已发布智能体从列表卡片打开模态对话弹窗，登录用户与**生产版本**对话；回答与模型思考过程逐字流式展示，过程步骤级可见，敏感工具就地审批（见 [聊天页设计](./2026-12-09-agent-chat-page-design.md)，2026-12-09 增补、2026-12-12 修订）。
- 会话：对话弹窗左侧栏与后台「会话记录」页可按智能体浏览、搜索、回看与续聊历史会话；会话可软删除，运行记录保留（2026-12-12 增补）。
- 首次启动种子数据：一个内置 MCP 示例 server（时间 / 计算 / echo 之类）+ 一个挂了它的示例 Agent。

### 5.5 接口与鉴权

外部（供业务系统调用）：
- `POST /v1/agents/{id}/runs`：输入 message，可带 `session_id` → 返回 `run_id`（异步）。
- `GET /v1/runs/{id}`：状态与结果。
- `GET /v1/runs/{id}/events`：SSE，事件包含步骤事件、思考增量（`reasoning_delta`）与正文增量（`delta`），模型生成期间逐块实时推送；对话弹窗（使用与调试）也走这条流。

内部（页面用）：agents CRUD、publish、rollback、`GET /api/agents/{id}/api-key`（查看已签发 key）、runs 列表 / 详情、`POST /api/agents/{id}/chat/runs`（对话发起：`target` 选生产版本 / 草稿 / 指定版本，mode 相应为 chat / playground）、会话列表 / 详情 / 删除、datasets / evaluations、alert rules、approvals。

鉴权：第一版邮箱密码 + 两种角色；外部调用用 API key。**仅 `admin` 可做**：用户管理、模型供应商配置（含密钥）。其余（智能体、工具及其凭证、skills、评测、告警）两种角色都可。按需求文档四类人员的细粒度权限延后。

不做（第一版）：OpenAI 兼容的 chat 接口、定时触发、嵌入挂件。

### 5.6 观测

- 每一步写 Postgres `steps` 表；同时经 AI SDK 的 OTel 遥测导出到 trace 后端（一次 Run = 一条 trace）。
- 运行详情页：时间线，每步可展开看输入 / 输出 / token / 耗时 / 错误。
- 运行列表页：成功率、平均步数、平均 token、p95 延迟。
- 平台只存「够回放和告警」的数据；跨运行检索与成本分析交给 trace 后端。第一版不做数据清理。

### 5.7 评测（阶段 2）

- **打分逻辑在平台内**：`score(case, output) → { score, reason }`。第一个实现是 LLM-as-Judge：judge 模型 + 可编辑评分标准 prompt，输出 JSON（1–5 分 + 理由）。后续可加精确匹配、正则、人工打分。结果写入 Postgres（可再同步为 trace 标注）。
- **离线**：选版本 + 用例集 → 批量运行（`mode = evaluation`，不计入生产指标）→ 打分 → 报告：均分、分布、逐用例对比上一版本。
- **在线**：按比例抽样生产运行 → 同样打分 → 分数挂在 Run 上，指标进告警。
- 生产运行可一键转为用例。

### 5.8 告警（阶段 2）

- 规则：时间窗口 + 指标（错误率、p95 延迟、judge 均分环比下降）+ 阈值 → webhook（钉钉 / 企微 / Slack 兼容格式）或邮件。
- worker 每 60 秒扫一次。
- 回滚：版本页一键把生产指针指回旧版本，不涉及重新部署。

### 5.9 人工介入（阶段 3）

- 阶段 1 已具备：`sensitive` 标记、暂停点、状态持久化。
- 阶段 3 加：审批列表页；批准 / 拒绝 / 改参数后继续；超时策略（默认超时自动拒绝）；通知。
- 不做：在任意步骤断点接管。

### 5.10 分阶段

**阶段 1（闭环）**：模型供应商配置、Agent CRUD + 发布 / 回滚、tools（MCP HTTP + HTTP tool）、skills、运行策略、循环 + 步骤持久化、worker 队列、运行详情时间线、playground、OTLP trace 接入（Phoenix）、登录 + 示例 Agent、Compose。

**阶段 2**：用例集、离线评测 + judge、在线抽样、告警规则 + 通知。

**阶段 3**：审批流完整 UI 与策略。

**迭代 2（2026-12-14，已批准）**：阶段 2 全部内容，外加子智能体、节点重跑、调用过程流程图、摘要压缩；详见 [迭代 2 设计](./2026-12-14-iteration-2-design.md)。

**迭代 3（2026-12-15，已批准）**：列表分页、运行流程图（取代迭代 2 的树状列表视图）、评测编辑；详见 [迭代 3 设计](./2026-12-15-iteration-3-design.md)。

每个阶段结束都要能 `compose up` 跑通并演示。

### 5.11 留给建造者

- 具体 ORM（Drizzle / Prisma）、校验库、UI 组件库、鉴权库。
- Postgres 队列实现（`SKIP LOCKED` 轮询或 `LISTEN / NOTIFY`）。
- ~~Langfuse 的具体部署方式~~ → 已定：Arize Phoenix 单容器，复用平台 Postgres（独立库）。
- 密钥加密：AES-GCM + 环境变量主密钥即可，不要求 KMS。
- SSE 事件格式、页面布局与交互细节（页面布局与交互的现行规则见 `apps/web/docs/ui-patterns.md`）。
- 内置示例 MCP server 的具体工具。
- 测试策略：运行循环与运行策略必须有单元测试；judge 用 mock 模型。
