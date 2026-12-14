# Spec Delta

## MODIFIED Requirements

### Requirement: 智能体 API key
每个智能体 SHALL 有一个平台签发的稳定 API key，平台以哈希用于鉴权并以加密形式存储原文供登录后再次查看；外部调用默认打到生产版本，带 version 参数时 MUST 调用指定版本；发布新版本不改变 key。用户 SHALL 能在智能体卡片的 API key 弹窗中生成、默认掩码查看与切换明文、一键复制及经确认后重置 key；对早先仅存哈希无密文的旧 key MUST 提示需重置后方可查看。

#### Scenario: 发布后 key 不变
- **WHEN** 智能体从 v1 发布到 v2
- **THEN** 原 API key 继续有效，默认调用打到 v2

#### Scenario: 钉住版本
- **WHEN** 外部调用带 version=v1
- **THEN** 按 v1 运行，即使生产指针已指向 v2

#### Scenario: 生成与再次查看 key
- **WHEN** 用户在智能体卡片点击「API key」打开弹窗，生成 key 后关闭弹窗并再次打开
- **THEN** 弹窗显示已签发状态（默认掩码），点击显示可查看原文并支持复制

#### Scenario: 重置 key
- **WHEN** 用户在 API key 弹窗点击「重置 API key」并确认
- **THEN** 生成并保存新 key，弹窗更新为新 key，旧 key 立即失效

#### Scenario: 查看 key 失败时不提供签发 / 重置
- **WHEN** 打开「API key」弹窗时查询接口失败
- **THEN** 弹窗显示「加载失败」与「重试」，不显示「签发 API key」「重置 API key」（避免把线上 key 顶掉）

#### Scenario: 历史仅存哈希的旧 key
- **WHEN** 用户打开一个迁移前已签发、库内仅有哈希无密文的智能体 API key 弹窗
- **THEN** 提示旧 key 无法查看原文，可点击「重置 API key」生成新 key

## ADDED Requirements

### Requirement: 智能体卡片与详情页操作分工
智能体列表卡片 SHALL 在标题行与介绍之间展示分隔线，并在卡片底部集中提供「使用」（已发布）或「调试」（草稿）、「发布」与「API key」操作按钮；智能体详情页 MUST NOT 显示「发布」「使用」按钮或「API key」区块，仅保留草稿配置编辑与版本历史/回滚。

#### Scenario: 在卡片上直接发布
- **WHEN** 用户在智能体列表卡片点击「发布」
- **THEN** 立即生成新版本并推进生产指针，提示发布成功并更新卡片状态徽标与操作按钮，不跳转页面

#### Scenario: 详情页不含发布、使用与 API key
- **WHEN** 用户打开任意智能体的详情页
- **THEN** 仅看到草稿配置编辑表单（含保存与删除）以及版本历史表（含回滚），看不到「发布」「使用」与「API key」控件
