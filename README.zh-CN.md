# Super DSH

> 给 DeepSeek Harness 的超长上下文、Super Agent 多会话协作与 API 安全插件。
> **TRYING 系列 · TRY MORE INTERESTING**

Super DSH 把一段（或一组）真实会话整理成可导航的分层档案：

```text
全文摘要 → 项目目录 → 单章摘要 → 重要命令 / 重要回答 → 原文（按 seq 精确回查）
```

它不是“把历史再塞一遍”的压缩器，而是一个**可回查的上下文索引**：摘要可以是有损的，但每一条引用都落在原始会话的 `seq` 上，随时能用 `read` 回到逐字原文。

---

## 1. 五个能力

| 能力 | 做什么 | 关键点 |
|---|---|---|
| **超长上下文与脉络整理** | 调用 AI 写项目摘要、目录、章节摘要；自动提取重要命令与重要回答 | 优先无损；原文永不删除；AI 失败时自动降级为启发式摘要 |
| **替代 PowerShell 5.1** | 检测/安装 PowerShell 7，让 DSH 内置 `pwsh` 工具自动解析 7.x | 不写死路径；优先 `C:\Program Files\PowerShell\7\pwsh.exe` |
| **API 安全集成** | 记录调用数、Token、费用；检测分钟/小时突增、未归属调用、官方账单差额 | 账本只统计经过 DSH 的调用；差额提示疑似泄露 |
| **Super Agent** | 2–10 个会话建立关联组，共享目录、全文摘要、章节摘要、关键命令 | 共享摘要，不把原文拼成假对话；原文仍按会话隔离 |
| **开源与持久化** | GitHub 仓库、TRYING 图标、控制台赞赏码、完整文档 | 所有数据落在 `$DSH_HOME/super-dsh`，重启不丢 |

---

## 2. 安装

### 2.1 从本地目录安装（当前方式）

在 DeepSeek Harness 中通过 `plugin_manager` 的 `install_bundle` 安装本目录，或在已安装 `dsh` CLI 的环境执行：

```powershell
dsh plugin --profile desktop add C:\path\to\super-dsh
```

安装后刷新 Web GUI。插件行会出现在 **Settings → Plugins**，标题为 `Super DSH`，使用 TRYING 橙色图标。

### 2.2 从 GitHub 安装（仓库发布后）

```powershell
dsh plugin --profile desktop add github:thepgl114514/super-dsh
```

> 仓库地址以实际发布账号为准；控制台「关于」页也会显示仓库入口。

### 2.3 验证

1. 输入框下方出现橙点的 **Super DSH** 胶囊；
2. 点击胶囊打开控制台；
3. 总览页显示 `PowerShell 7.x`、档案数、今日调用；
4. 在「上下文」页选择当前会话，点击「建立档案（调用 AI）」；
5. 回到对话，问模型“先读 Super DSH 的项目摘要和目录”，模型会调用 `super_context`。

---

## 3. 分层上下文怎么工作

### 3.1 五层读取协议

| 层 | 内容 | 何时读 |
|---|---|---|
| L0 全文摘要 | 项目是什么、为什么做、做到哪、关键取舍、未完成事项 | 每次先读；也作为运行时上下文卡片自动注入 |
| L1 项目目录 | 2–6 个项目部分 + 章节 id / 标题 | 判断“该读哪几章” |
| L2 章节摘要 | 单章 120–260 字 + 关键点 | 只读相关章节 |
| L3 重要命令 / 回答 | 从原文逐字校验的命令与回答引用 | 需要复现操作或原话证据 |
| L4 原文 | 按 `seq` 范围读取完整消息、工具调用与输出 | 精确核对、排错、引用 |

`super_context` 的推荐调用顺序：

```text
action="overview"                       # L0 + L1
action="toc"                            # 章节列表
action="chapter" chapterId="ch-03"      # L2 + L3
action="read" fromSeq=120 toSeq=188     # L4 精确原文
action="search" query="Cloudflare"      # 全档案 + 原文搜索
```

### 3.2 无损优先

- **原文是唯一事实源**：档案只是 `$DSH_HOME/super-dsh/index/*.json` 的派生缓存，不写 Session 日志，不删任何事件。
- **命令/回答引用必须逐字命中**：AI 返回的 `commands[].text` 必须在原始 `[CMD]` 行里能找到；`answers[].quote` 必须是章节原文的子串，否则丢弃。
- **章节带 seq 范围**：`fromSeq` / `toSeq` 指向原始事件，`read` 可完整回查。
- **压缩只作用于“阅读路径”**：不是把历史改写成另一份不可逆文本。

### 3.3 章节如何切

- 先抽取 `user/message`、`assistant/message` 的可见文本、`tool/call`、`tool/result`、斜杠命令；
- 忽略 reasoning、stream chunk、request header、日志内部事件；
- 按用户消息边界与目标字符数（默认 26,000）切章；
- 对超长会话做**时间线采样**：保留所有用户消息、命令、错误，均匀采样中段助手文本与普通工具输出；`sampled: true` 会在控制台提示；
- 被 compaction 替换掉的旧 surface 节点会按 `surfaceOp.replace` 的 seq 范围排除，避免重复索引。

### 3.4 AI 失败怎么办

- 无 LLM、网络错误、JSON 不合法 → 该章节使用**启发式摘要**；
- 项目摘要用章节标题和摘要拼装；
- 控制台显示「部分启发式」，不会把失败伪装成成功；
- 下次手动「重建档案」会重试。

### 3.5 自动索引

- 监听 `turn/end`，延迟约 12 秒；
- 新内容不足 `autoIndexMinNewChars`（默认 1,800 字符）则跳过；
- 只重新摘要 hash 变化的章节；
- 每轮最多 `maxChapterCalls`（默认 8）次 AI 调用，超出部分用启发式；
- 不设每日预算上限；上下文、输出、并发由用户自由设置，留空/0 即平台最高；
- 默认只注入一句固定的“档案可用”指针，不把摘要塞进每轮请求；这样不会因档案更新而改写 prompt 前缀、破坏缓存。需要摘要时由模型调用 `overview`。喜欢自动摘要可把 `contextCardMode` 改为 `summary`。

### 3.6 会话范围：默认只看当前对话

控制台的费用、Token、档案默认**跟随当前对话**。切换 DSH 会话时，总览与 API 安全会自动切到新会话。

在 **设置 → 数据显示范围** 中可改为“全部对话”；该选择保存在浏览器 localStorage，刷新页面仍生效。

### 3.7 不自动降低模型能力

v1.7.0 起**取消自动低推理加速**：

- 不自动把 `reasoningEffort` 改成 `low`；
- 不自动降低输出上限；
- 不自动跳过工具；
- 极速模式仍然存在，但必须由用户手动选择，并明确接受回答风格变化。

### 3.8 工作模式

右下角常驻 **模式** 按钮，集中选择：自动、极速、PPT、代码、论文、数据、研究、翻译、写作。

每个模式只改变回答路径与提示，不改变模型能力上限：

- **极速**：直接答，不读档案/工具；
- **PPT**：大纲 → 页面 → 数字/溢出校验；
- **代码**：先读文件，最小改动，运行测试；
- **论文**：结构、引用、可验证来源；
- **数据**：口径、公式、复现校验；
- **研究**：检索、来源、事实/推断分开；
- **翻译**：术语、语气、格式；
- **写作**：提纲、正文、自检。

模式保存在 `settings.json`，刷新后保留。缓存折扣仍归功于 DeepSeek 平台，不计入插件节省。

### 3.9 工具输出：严格无损

控制台 → **总览 → 工具输出实时压缩**：

- 只做确定性无损压缩：JSON / JSONL 去掉多余空白，逐值保留；
- 普通文本、日志、错误输出**原样放行**，不截断、不替换；
- 不做 stub、不做去重、不改写历史；
- 大输出仍可落盘，用 `super_expand` 取回原文；
- 不改变模型推理强度、输出上限或工具链。

代价是普通文本不再有 84.8% 这类压缩；收益是模型看到的字节与未装插件时一致，**不引入输出降质**。

档案摘要同样只用于导航，事实必须用 `read` 回原文核对。

---

## 4. Super Agent：把多个会话连起来

### 4.1 创建关联组

控制台 → **Super Agent**：

1. 选择 2–10 个会话；
2. 填组名（例如“KARDS 站点 · 全栈”）；
3. 创建。

### 4.2 共享什么

- 每个成员的项目摘要、关键点、目录、章节摘要、重要命令；
- 一个「联合目录」，AI 可以按 `sessionId + chapterId` 精确读取；
- 一个「联合摘要」预览（成员项目摘要拼接）。

### 4.3 不共享什么

- 不把原文拼成一条假对话；
- 不跨会话共享原始工具输出；
- 读取原文时必须显式指定 `sessionId`，避免模型把两个项目的代码混在一起。

### 4.4 工具用法

```text
super_context action="group" groupId="grp-1a2b3c4d"
super_context action="chapter" sessionId="session-..." chapterId="ch-02"
super_context action="read" sessionId="session-..." fromSeq=0 toSeq=120
super_context action="create_group" name="..." members=["session-a","session-b"]
super_context action="link" groupId="grp-..." sessionId="session-c"
```

---

## 5. API 安全

### 5.1 记录什么

每次 `llm/stream` 记录：

- 时间、provider、model、sessionId、purpose；
- `inputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens`、`reasoningTokens`；
- 按官方单价计算的费用、平台缓存折扣、耗时、结束状态（ok / error / aborted）。

**不记录提示词、回答、工具输出、API Key。**

### 5.2 费用怎么算（精确分桶）

DSH 的 provider usage 已经给出四个精确桶，Super DSH 不再用字符数猜：

```text
cost = 未缓存输入 × inputRate
     + 缓存命中 × cacheReadRate
     + 缓存写入 × cacheWriteRate
     + 输出 × outputRate
```

价目内部统一为 **USD / 1M tokens**，界面默认 **人民币** 显示（汇率可设，USD 一键切换）。`reasoningTokens` 已包含在 output 中，不再重复加。

**DeepSeek 官方价（峰/谷）**

| 模型 | 未命中输入 | 缓存命中 | 输出 | 缓存写 |
|---|---:|---:|---:|---:|
| `deepseek-flash` 峰时 | $0.30 | $0.006 | $1.20 | $0 |
| `deepseek-flash` 谷时 | $0.15 | $0.003 | $0.60 | $0 |
| `deepseek-v4-pro` 峰时 | $1.32 | $0.044 | $3.96 | $0 |
| `deepseek-v4-pro` 谷时 | $0.66 | $0.022 | $1.98 | $0 |

峰时：`01:00–04:00`、`06:00–10:00` UTC，周一至周五，中国法定节假日除外；其余时间谷时 5 折。

**Kimi / Moonshot 主要路由**

| 模型 | 未命中输入 | 缓存命中 | 输出 |
|---|---:|---:|---:|
| `kimi-k3` | $3.00 | $0.30 | $15.00 |
| `kimi-for-coding` | $0.95 | $0.19 | $4.00 |
| `kimi-k2.6` | $0.95 | $0.16 | $4.00 |
| `kimi-k2.7-code` | $0.95 | $0.19 | $4.00 |
| `k3-256k` | 免费 | 免费 | 免费 |

**OpenAI / Claude / GLM / 千问（参考价）**

| 模型 | 未命中输入 | 缓存命中 | 输出 |
|---|---:|---:|---:|
| GPT-5.2 / 5.1 / 5 | $1.25 | $0.125 | $10.00 |
| GPT-5 mini | $0.25 | $0.025 | $2.00 |
| GPT-4.1 | $2.00 | $0.50 | $8.00 |
| Claude Opus 4.5 | $15.00 | $1.50 | $75.00 |
| Claude Sonnet 4.5 | $3.00 | $0.30 | $15.00 |
| Claude Haiku 4.5 | $1.00 | $0.10 | $5.00 |
| GLM-5.3 | $0.85 | $0.17 | $3.40 |
| GLM-5.3 Flash | $0.28 | $0.056 | $1.13 |
| Qwen3-Max | $0.85 | $0.17 | $3.40 |
| Qwen3-Coder-Plus | $0.56 | $0.11 | $2.25 |

完整表（37 条价目，含 CN 路由、context window、官方来源、缓存写说明）见 [docs/PRICING.md](docs/PRICING.md)。OpenAI / Claude / GLM / 千问为参考价，实际账单以供应商平台为准。价格表在 `lib/pricing.js` 的 `PRICE_BOOK`；可在 `Config.pricing` 覆盖：

```yaml
pricing:
  deepseek-official/deepseek-flash:
    input: 0.30
    cacheRead: 0.006
    cacheWrite: 0
    output: 1.20
```

> 这是按 provider 精确 usage 与官方公开价计算的金额；实际发票仍可能受税费、四舍五入、节假日和供应商调价影响。

> **缓存折扣不属于本插件的节省。** 缓存命中带来的低价归功于 DeepSeek 优秀的上下文缓存体系；Super DSH 只负责准确展示命中率与平台折扣，不把它算进“插件节省”。PPT 与宣传也不会把缓存折扣计入插件成绩。

### 5.3 告警

| 告警 | 触发 |
|---|---|
| `hourly-burst` | 最近 1 小时调用 ≥ `hourlyCallWarning` |
| `minute-burst` | 最近 1 分钟调用 ≥ `minuteCallWarning` |
| `unattributed` | 有调用没有 `sessionId` 且不是辅助调用 |
| `official-gap` | 官方账单 − 本地账本 > `officialGapWarningUsd` |
| `unpriced` | 模型没有配置单价 |
| `failures` | 今日存在失败/中止调用 |

### 5.4 “未记录调用”怎么判断

本插件只能看见**经过本机 DSH** 的调用。若你在供应商控制台看到的今日账单高于本账本，差额可能来自：

- 另一台设备/另一个 DSH 实例；
- 其他程序复用了同一个 API Key；
- 密钥泄露；
- 供应商价格调整（本地单价表过时）。

控制台「API 安全 → 官方账单核对」填入官方今日消费，即可计算差额并触发 `official-gap`。**若差额无法解释，请立即在供应商控制台轮换 API Key。**

### 5.5 双币显示

控制台右上角可在 **$ USD / ¥ CNY** 之间切换。汇率默认 `7.1`，在 **设置 → 上下文/输出/并发** 中可改；只影响展示，不改变供应商实际美元账单。

### 5.6 自动为本机省 Token

控制台 → **设置 → 本机最佳省 Token 设置**：

- 读取 CPU、内存、磁盘、DSH 当前模型上下文、会话规模、缓存命中率；
- 自动选择是否开启索引、章节大小、单会话采样上限、单次 AI 调用次数；
- 索引模型优先沿用已验证的当前路由，避免切到无凭据/已过期的“免费”路由；
- 索引调用使用 `reasoningEffort=low`；
- 档案卡默认使用固定最小提示，避免每次改写前缀导致缓存失效；
- `read` 默认只返回 12k 字符，避免一次拉回整章；
- 短会话自动关闭索引，避免“为了省 Token 先花 Token”。

自动调优在首次启动后运行，指纹变化（硬件/模型/会话规模档位）时重新计算；关闭自动调优后保留手动设置。每次结果会显示理由，可随时重新计算。

---

## 6. PowerShell 7

### 6.1 为什么

Windows PowerShell 5.1 使用 .NET Framework，UTF-8、并发、模块生态与现代 PowerShell 差异大。PowerShell 7 是跨平台、基于 .NET 的现代版本。DSH 的 `dsh-pwsh-local` 按以下顺序解析：

1. 配置的 `pwshPath`
2. 插件便携运行时 `$DSH_HOME/super-dsh/runtime/pwsh/7.7.0/pwsh.exe`
3. `C:\Program Files\PowerShell\7\pwsh.exe`
4. PATH 中的 `pwsh.exe`
5. Windows PowerShell 5.1（最后兜底）

本插件把便携运行时目录注入 Host 进程的 PATH，并把已经构造的 DSH pwsh 执行器重新绑定到 7.x；因此**不需要管理员权限**，也不需要重启 GUI。

### 6.2 安装

控制台 → **设置 → PowerShell 7** → 「安装 / 升级 PowerShell 7」：

- 优先下载官方 portable ZIP，解压到 `$DSH_HOME/super-dsh/runtime/pwsh/7.7.0`；
- 下载源支持官方 GitHub 与两个镜像回退；
- 失败时再尝试 `winget install --id Microsoft.PowerShell --exact --silent`；
- 显示安装输出，安装后重新检测。

也可以手动安装：

```powershell
winget install --id Microsoft.PowerShell --exact
# 或从 https://aka.ms/powershell-release?tag=stable 下载 MSI/ZIP
```

### 6.3 验证

```powershell
$PSVersionTable.PSVersion
# Major 应为 7
```

安装到插件便携运行时（或 well-known 路径）后，DSH 内置 `pwsh` 工具无需重启即可在下一次调用解析到 7.x；可用控制台「设置」页确认 `内置工具将使用` 的路径。

### 6.4 安全边界

- 本插件不提供绕过沙箱的 shell 工具；实际命令仍走 DSH 内置 `pwsh` 工具及其权限/沙箱策略。
- winget 安装是**用户点击后**的系统变更，可能需要管理员确认；插件不会静默安装。

---

## 7. 控制台

输入框下方的 **Super DSH** 胶囊打开控制台，包含六个页签：

1. **总览**：品牌、运行状态、KPI、安全告警、最近会话、Super Agent 入口；
2. **上下文**：会话选择、项目摘要、关键点、目录、章节展开、原文读取、搜索；
3. **Super Agent**：创建/查看/移出关联组、联合目录；
4. **API 安全**：今日/7 天/30 天、24 小时柱状图、官方账单差额、调用明细、清空账本；
5. **设置**：自动索引开关、章节大小、采样上限、数据目录、PowerShell 安装；
6. **关于**：版本、TRYING 系列、GitHub、赞赏码。

TRYING 图标位于控制台头部与「关于」页，表示与 TRYING 产品系列关联。赞赏码**只出现在控制台**，不进入 README、仓库首页或任何推广页。

赞赏码说明（原文）：

> 因为本项目有 AI 参与，且为无盈利性公益项目，故设此赞赏码用于补贴 Token 费用。赞赏码本意为回归成本，所以仅设 1 至 6 元小额赞赏。在确保自身经济实力的情况下进行赞助。

赞赏完全自愿，不影响任何功能。

---

## 8. 持久化

数据目录：`$DSH_HOME/super-dsh`（通常是 `C:\Users\<你>\.dsh\super-dsh`）。

```text
super-dsh/
├─ index/
│  ├─ session-xxxx.json       # 每个会话的档案（摘要/目录/命令/回答/seq 范围）
│  └─ ...
├─ groups.json                # Super Agent 关联组
├─ usage.json                 # API 用量、费用、官方账单核对、最近调用
├─ settings.json              # 控制台开关（自动索引、上下文/输出/并发、汇率）
└─ ...
```

特点：

- **原子写入**：先写临时文件再 rename，避免半截 JSON；
- **同文件串行写**：账本高频写入不会乱序；
- **会话日志不动**：插件从不 `append` 到 Session，也不删除事件；
- **可重建**：删除 `index/` 只丢缓存，点「重建档案」即可恢复；
- **可备份**：复制整个 `super-dsh/` 即可迁移；
- **隐私**：`usage.json` 不含提示词；`index/*.json` 含摘要、命令和原文摘录（可能有敏感信息），请按敏感数据保护。

---

## 9. 配置参考

`cordis.patch.yml` 或插件 Config：

| 字段 | 默认 | 说明 |
|---|---|---|
| `autoIndex` | `true` | 回合结束自动增量整理 |
| `autoIndexMinNewChars` | `1800` | 新内容少于此值跳过 |
| `chapterChars` | `26000` | 单章目标字符数 |
| `maxSessionChars` | `700000` | 单会话索引采样上限 |
| `maxChapterCalls` | `6` | 单次刷新最多 AI 章节调用 |
| `officialGapWarningUsd` | `0.5` | 官方账单差额告警阈值 |
| `hourlyCallWarning` | `120` | 每小时调用告警 |
| `minuteCallWarning` | `20` | 每分钟调用告警 |
| `maxGroupMembers` | `10` | Super Agent 成员上限 |
| `indexModel` | `''` | 索引模型；空 = 跟随当前默认模型 |
| `indexReasoningEffort` | `low` | 索引调用推理强度 |
| `contextCardMode` | `minimal` | `off` / `minimal` / `summary`；默认固定最小卡，保护缓存 |
| `toolOutputPreview` | `600` | 档案里普通工具输出预览字符数 |
| `readLimit` | `12000` | `read` 默认返回字符上限 |
| `maxContextTokens` | `0` | 上下文上限；0 = 平台最大 |
| `maxOutputTokens` | `0` | 输出上限；0 = 平台最大 |
| `maxConcurrency` | `0` | 索引并发；0 = 平台最高 |
| `usdCnyRate` | `7.1` | 控制台 USD → CNY 汇率 |
| `liveCompress` | `true` | 当前轮工具输出无损压缩 |
| `liveLossless` | `true` | 严格无损：只处理 JSON/JSONL |
| `liveDedupe` | `false` | 去重默认关闭；会替换上下文，不接受降质时不要开启 |
| `liveMinBytes` | `1400` | 触发压缩的最小字节 |
| `liveDedupeTtlMs` | `600000` | 去重窗口（毫秒） |
| `liveMaxBytes` | `8388608` | 单次处理上限 |
| `autoTune` | `true` | 首次启动后自动选择本机最佳设置 |
| `pwshPath` | `''` | 显式 pwsh 路径；空 = 自动检测 |
| `pricing` | `{}` | 覆盖默认单价表 |
| `deepseekHolidays` | `[]` | DeepSeek 峰谷计价的中国法定节假日日期 |

运行时开关（自动索引、上下文/输出/并发、汇率、自动调优、档案卡模式）也可在控制台修改，写入 `settings.json`，重启后保留。自动调优会写入 `autoTuneFingerprint`、`autoTuneReasons`、`hardware` 等诊断字段。

---

## 10. 工具参考

### `super_context`

| action | 作用 |
|---|---|
| `overview` | 全文摘要 + 关键点 + 目录 + 顶部命令 |
| `toc` | 章节列表 |
| `chapter` | 单章摘要、关键点、命令、回答 |
| `read` | 按 seq/query 读取逐字原文，支持 offset/limit，默认 12k 字符 |
| `search` | 同时搜档案与原文 |
| `refresh` | 建立/重建档案（调用 AI） |
| `status` | 版本、会话数、档案数、PowerShell 状态、用量摘要 |
| `group` | 读取 Super Agent 联合目录 |
| `list_groups` | 列出关联组 |
| `create_group` | 创建关联组 |
| `link` / `unlink` | 加入/移出关联组 |
| `delete_group` | 删除关联组 |
| `list_sessions` | 列出可见会话 |

---

## 11. 已知限制

- **摘要是有损的**：AI 可能漏掉细节；关键证据请 `read` 原文。
- **费用按精确 usage + 官方公开价计算**：仍不是供应商发票；税费、四舍五入、节假日和调价可能造成差异，单价表需维护。
- **只看见 DSH 调用**：本插件无法读取供应商控制台或其他设备的调用；官方账单核对是人工输入。
- **超长会话会采样**：默认最多索引 700k 字符；超过后中段采样，但原文仍完整。
- **Super Agent 不是子代理运行时**：它共享档案与目录，不自动创建新的 DSH Agent；需要新建子代理时仍用 DSH 的 `subagent`。
- **自动索引会消耗 Token**：不设预算上限，但受单次章节调用数与自动索引开关控制；可在控制台关闭。
- **PowerShell 安装依赖 winget/网络**：安装失败时控制台会显示原因，可手动安装。

---

## 12. 开发与测试

```powershell
cd super-dsh
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

项目结构：

```text
index.js              Host 入口（工具、llm/stream、prompt、API、PowerShell）
client.js             Web 控制台（单文件 Client module）
lib/core.js           纯函数：抽取、切章、规范化、费用
lib/indexer.js        档案引擎：AI/启发式摘要、增量缓存、Super Agent
lib/source.js         Session 读取（live + persistence）
lib/store.js          原子 JSON 存储
lib/pricing.js        官方价目表（峰谷/缓存/完整模型）
lib/autotune.js       本机/DSH 自动调优
lib/usage.js          API 账本、精确费用与告警
lib/powershell.js     PowerShell 7 检测/安装
docs/                 架构、隐私、安全
test/                 Node 原生测试
```

---

## 13. TRYING 系列

Super DSH 是 **TRYING** 产品系列的一部分：

> **TRY MORE INTERESTING.**

橙色斜切标志与 “TRYING MORE INTERESTING” 字样是系列识别。控制台保留该标志，表示本项目与 TRYING 系列关联。

---

## 14. License

MIT。见 [LICENSE](LICENSE)。

Super DSH 不是 DeepSeek 官方产品，不修改模型权重，也不代表供应商计费。
