# Pricing / 费用计算

Super DSH 使用 **provider 返回的 exact usage** 计费，而不是用字符数猜 Token。

## 1. 四个计费桶

| 桶 | DSH `usage` 字段 | 含义 |
|---|---|---|
| 未缓存输入 | `inputTokens` | 没有命中缓存的 prompt Token，按 input 价 |
| 缓存命中 | `cacheReadTokens` | 命中 provider 上下文缓存的 prompt Token，按 cacheRead 价 |
| 缓存写入 | `cacheWriteTokens` | 写入缓存的 Token，按 cacheWrite 价 |
| 输出 | `outputTokens` | 生成 Token；`reasoningTokens` 是它的子集，**不重复加** |

```text
cost = input × inputRate
     + cacheRead × cacheReadRate
     + cacheWrite × cacheWriteRate
     + output × outputRate
```

所有单价单位均为 **USD / 1,000,000 tokens**。

DSH 的 `tokenUsage` projection 还提供会话级精确折叠：

```text
uncachedInputTokens
cacheReadTokens
cacheWriteTokens
outputTokens
```

Super DSH 同时展示“本插件账本”和“DSH tokenUsage”，差额包含安装前历史、其他实例或未经过本插件的调用，不等于泄露。

## 2. DeepSeek 官方价目表

来源：[DeepSeek Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing)

DeepSeek 有峰时/谷时：

- 峰时：`01:00–04:00`、`06:00–10:00` UTC，周一至周五，中国法定节假日除外；
- 谷时：其余时间，价格为峰时的 **50%**。

| 模型 | 计费项 | 峰时 | 谷时 |
|---|---|---:|---:|
| `deepseek-flash` | 输入（缓存未命中） | $0.30 | $0.15 |
| `deepseek-flash` | 输入（缓存命中） | $0.006 | $0.003 |
| `deepseek-flash` | 输出 | $1.20 | $0.60 |
| `deepseek-flash` | 缓存写入 | $0 | $0 |
| `deepseek-v4-pro` | 输入（缓存未命中） | $1.32 | $0.66 |
| `deepseek-v4-pro` | 输入（缓存命中） | $0.044 | $0.022 |
| `deepseek-v4-pro` | 输出 | $3.96 | $1.98 |
| `deepseek-v4-pro` | 缓存写入 | $0 | $0 |

兼容名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` 由 DeepSeek 按 `deepseek-flash` 计费；Super DSH 做同样映射。`deepseek-chat` / `deepseek-reasoner` 是兼容路由，分别按 Flash / 2× Flash 计。

## 3. Kimi / Moonshot 官方价目表

来源：

- [Kimi 模型推理价格](https://platform.kimi.com/docs/pricing/chat)
- [Kimi 上下文缓存](https://platform.kimi.com/docs/guide/context-caching)
- DSH 内置 pi-ai 官方目录（USD 折算）

| Provider | 模型 | 输入（未命中） | 缓存命中 | 缓存写 | 输出 | 上下文 |
|---|---|---:|---:|---:|---:|---:|
| `kimi-coding` | `k3.1-pro` | $2.00 | $0.20 | $0 | $10.00 | 1,048,576 |
| `kimi-coding` | `k3.1-pro-highspeed` | $4.00 | $0.40 | $0 | $20.00 | 1,048,576 |
| `kimi-coding` | `k3` | $3.00 | $0.30 | $0 | $15.00 | 1,048,576 |
| `kimi-coding` | `k3-256k` | 免费 | 免费 | 免费 | 免费 | 262,144 |
| `kimi-coding` | `kimi-for-coding` | $0.95 | $0.19 | $0 | $4.00 | 1,048,576 |
| `kimi-coding` | `kimi-for-coding-highspeed` | $1.90 | $0.38 | $0 | $8.00 | 262,144 |
| `moonshotai` | `kimi-k2.6` | $0.95 | $0.16 | $0 | $4.00 | 262,144 |
| `moonshotai` | `kimi-k2.7-code` | $0.95 | $0.19 | $0 | $4.00 | 262,144 |
| `moonshotai` | `kimi-k2.7-code-highspeed` | $1.90 | $0.38 | $0 | $8.00 | 262,144 |
| `moonshotai` | `kimi-k3` | $3.00 | $0.30 | $0 | $15.00 | 1,048,576 |
| `moonshotai` | `kimi-k3.1-pro` | $2.00 | $0.20 | $0 | $10.00 | 1,048,576 |
| `moonshotai-cn` | `kimi-k2.6` | $0.95 | $0.16 | $0 | $4.00 | 262,144 |
| `moonshotai-cn` | `kimi-k2.7-code` | $0.95 | $0.19 | $0 | $4.00 | 262,144 |
| `moonshotai-cn` | `kimi-k2.7-code-highspeed` | $1.90 | $0.38 | $0 | $8.00 | 262,144 |
| `moonshotai-cn` | `kimi-k3` | $3.00 | $0.30 | $0 | $15.00 | 1,048,576 |
| `moonshotai-cn` | `kimi-k3.1-pro` | $2.00 | $0.20 | $0 | $10.00 | 1,048,576 |

Kimi 官方人民币价目表（K2.6）：缓存命中 ¥1.10 / 1M，未命中 ¥6.50 / 1M，输出 ¥27.00 / 1M。上表使用 DSH 官方目录的 USD 折算，便于统一展示；实际账单以平台为准。

K3 系列缓存写入可能按 5min / 1h TTL 单独计费；DSH 目录当前将 `cacheWrite` 记为 0。若账单显示缓存写入费用，请在 `lib/pricing.js` 中为对应模型设置 `cacheWrite`。

## 3.5 OpenAI / Claude / GLM / 千问

Super DSH 1.6.0 将价目扩展到 37 条，覆盖六大模型家族。以下为 **参考价**（USD / 1M tokens），实际以供应商平台为准：

| 模型 | 未命中输入 | 缓存命中 | 输出 |
|---|---:|---:|---:|
| GPT-5.2 / 5.1 / 5 | 1.25 | 0.125 | 10.00 |
| GPT-5 mini | 0.25 | 0.025 | 2.00 |
| GPT-4.1 | 2.00 | 0.50 | 8.00 |
| Claude Opus 4.5 | 15.00 | 1.50 | 75.00 |
| Claude Sonnet 4.5 | 3.00 | 0.30 | 15.00 |
| Claude Haiku 4.5 | 1.00 | 0.10 | 5.00 |
| GLM-5.3 | 0.85 | 0.17 | 3.40 |
| GLM-5.3 Flash | 0.28 | 0.056 | 1.13 |
| Qwen3-Max | 0.85 | 0.17 | 3.40 |
| Qwen3-Coder-Plus | 0.56 | 0.11 | 2.25 |

来源：
- OpenAI：https://openai.com/api/pricing/
- Anthropic：https://www.anthropic.com/pricing
- 智谱：https://open.bigmodel.cn/pricing
- 阿里云百炼：https://www.alibabacloud.com/help/en/model-studio/models

界面默认 **中文 + 人民币**，汇率来自 `usdCnyRate`（默认 7.1），右上角可切 USD。GLM / 千问的人民币目录价按该汇率折算为 USD 后参与计算；实际账单请以平台为准。

## 4. 免费路由

`our-free-model` 与 `our-free-model-region` 按 0 计费，并在界面显示“免费”。免费额度可能受上游限制；它不会让 `tokenUsage` 失真。

## 5. 平台缓存折扣（不计入插件节省）

Super DSH 同时计算：

```text
noCacheCost = (input + cacheRead + cacheWrite) × inputRate
            + output × outputRate

cacheSavings = max(0, noCacheCost - actualCost)
cacheHitRate = cacheRead / (input + cacheRead + cacheWrite)
```

这样你能看到“如果不命中缓存要花多少”，而不是只看到总 Token。这部分折扣来自 DeepSeek 平台的缓存体系，不能算作 Super DSH 的节省，也不会从总开支中再次扣除。

## 6. 自动调优如何省钱

自动调优选择：

- 短会话不索引（索引成本 > 读取收益）；
- 长会话使用较大章节（减少 AI 调用次数）；
- 低内存机器缩小采样窗口；
- 索引模型优先沿用已验证的当前路由；只有用户显式指定时才切换，避免因免费路由凭据失效而产生 AUTH 失败；
- 索引调用 `reasoningEffort=low`；
- 档案卡固定最小提示（不破坏 prompt 前缀缓存）；
- `read` 默认只返回 12k 字符，分页读取；
- 单次调用上限、自动索引开关；无每日预算，上下文/输出/并发 0 = 平台最高。

自动调优结果可在 **设置 → 本机最佳省 Token 设置** 查看理由并重新计算。

## 7. 双币显示与自由上限

控制台右上角可在 **USD / CNY** 间切换；汇率来自设置 `usdCnyRate`（默认 7.1），只改变展示，不改变实际美元账单。

用户可以自由设置：

| 设置 | 0 / 空值 | 说明 |
|---|---|---|
| `maxContextTokens` | 平台最大上下文 | 归档采样使用的上下文上限 |
| `maxOutputTokens` | 平台最大输出 | 索引/摘要调用输出上限 |
| `maxConcurrency` | 平台最高并发 | 同时进行的索引调用数 |

没有每日预算功能；插件不会因为花费达到某个金额而静默停止。

## 8. 维护

价格表在 `lib/pricing.js` 的 `PRICE_BOOK`。修改后重启插件即可；旧账本会在下次加载时按新表重算保留的调用记录（`pricingVersion`）。

法定节假日通过 `deepseekHolidays` 配置补充，例如：

```yaml
deepseekHolidays:
  - 2026-10-01
  - 2026-10-02
```
