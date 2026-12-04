# Super DSH

> Layered long-context archives, Super Agent Session links, API cost/anomaly monitoring, and PowerShell 7 provisioning for **DeepSeek Harness**.
>
> **TRYING series · TRY MORE INTERESTING**

Super DSH turns one or more real Sessions into a navigable archive:

```text
project summary → catalog → chapter summaries → important commands / answers → exact source by seq
```

The archive is a **derived, reversible index**, not a replacement for the Session log. Summaries may be lossy; every citation points at a `seq` and can be reopened verbatim with `read`.

---

## Features

| Feature | What it does |
|---|---|
| **Layered long context** | AI-written project summary, catalog, per-chapter summaries, exact commands and quoted answers. Automatic heuristic fallback when the model is unavailable. |
| **Replace PowerShell 5.1** | Detects/installs PowerShell 7 through winget. DSH's built-in `pwsh` tool resolves the well-known 7.x path before falling back to 5.1. |
| **API security** | Exact cache-miss/cache-hit/cache-write/output buckets, official peak/off-peak prices, cache savings, minute/hour bursts, unattributed calls, and official-bill gap detection. |
| **Super Agent** | Link 2–10 Sessions to share summaries, catalogs, chapter summaries, and commands without merging raw transcripts. |
| **Persistence** | Every artifact lives under `$DSH_HOME/super-dsh` as atomic JSON; restart-safe and rebuildable. |

---

## Install

### Local directory

Use the Harness `plugin_manager` `install_bundle` action, or:

```powershell
dsh plugin --profile desktop add C:\path\to\super-dsh
```

Refresh the Web GUI. The plugin row is **Super DSH** with the orange TRYING icon.

### GitHub (after publication)

```powershell
dsh plugin --profile desktop add github:thepgl114514/super-dsh
```

---

## Quick start

1. Click the orange-dot **Super DSH** pill below the composer.
2. Open **Context**, select the current Session, click **Build archive**.
3. Ask the model to read the archive first. It will call `super_context`.
4. Link related Sessions in **Super Agent**.
5. Check **API Security** and enter the provider's official daily total to detect unrecorded calls.
6. Open **Settings → PowerShell 7** to install/verify PowerShell 7.
7. The console follows the current Session by default; switch **Settings → Data range** to “All conversations” for machine-wide totals.
8. **Fully automatic routing** classifies the task: short/simple requests answer directly at low reasoning; complex code/paper/PPT/data/multi-step requests use high reasoning and the full tool path. There is no manual mode dock; uncertain cases default to complex.
9. **Overview → Live tool output** is strict-lossless: only JSON/JSONL whitespace normalization is applied. Ordinary text, logs and errors pass through unchanged; no truncation, replacement or dedupe. Large originals can still be spilled and retrieved with `super_expand`.

Full Chinese manual: [README.zh-CN.md](README.zh-CN.md). Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Privacy: [docs/PRIVACY.md](docs/PRIVACY.md).

---

## The reading protocol

| Layer | Content | When |
|---|---|---|
| L0 | Project summary | Read first on demand; only a fixed minimal pointer is injected by default, preserving the prompt cache |
| L1 | Catalog / parts | Decide which chapters matter |
| L2 | Chapter summary + key points | Read only relevant chapters |
| L3 | Commands and quoted answers | Reproduce operations or cite exact wording |
| L4 | Raw Session events | Exact evidence, debugging, verification |

Tool actions:

```text
super_context action="overview"
super_context action="toc"
super_context action="chapter" chapterId="ch-03"
super_context action="read" fromSeq=120 toSeq=188
super_context action="group" groupId="grp-1a2b3c4d"
```

---

## Lossless-first guarantees

- The Session log is never modified; the plugin only writes derived JSON.
- Commands must occur verbatim in the original `[CMD]` record.
- Answer quotes must be exact substrings of the chapter text.
- Every chapter stores its `fromSeq`/`toSeq`; raw text can always be reconstructed.
- Compaction replacements (`surfaceOp.replace`) are excluded from indexing by seq range.

---

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `autoIndex` | `true` | Index after `turn/end` with a short debounce |
| `autoIndexMinNewChars` | `1800` | Skip auto refresh below this much new text |
| `chapterChars` | `26000` | Target chapter size |
| `maxSessionChars` | `700000` | Timeline sampling cap per Session |
| `maxChapterCalls` | `6` | AI chapter calls per refresh |
| `maxContextTokens` | `0` | Context cap; 0 = platform maximum |
| `maxOutputTokens` | `0` | Output cap; 0 = platform maximum |
| `maxConcurrency` | `0` | Index concurrency; 0 = platform maximum |
| `usdCnyRate` | `7.1` | USD → CNY display rate |
| `officialGapWarningUsd` | `0.5` | Official-bill gap alert threshold |
| `hourlyCallWarning` | `120` | Calls/hour warning |
| `minuteCallWarning` | `20` | Calls/minute warning |
| `maxGroupMembers` | `10` | Super Agent member cap |
| `indexModel` | `''` | Empty = current default model |
| `indexReasoningEffort` | `low` | Low reasoning for index calls |
| `contextCardMode` | `minimal` | `off` / `minimal` / `summary`; minimal preserves the prompt cache |
| `toolOutputPreview` | `600` | Preview size for ordinary tool output in archives |
| `readLimit` | `12000` | Default `read` character cap |
| `autoTune` | `true` | Auto-select the best settings for this machine/profile |
| `pwshPath` | `''` | Empty = auto-detect |
| `pricing` | `{}` | Override per-million-token prices |
| `deepseekHolidays` | `[]` | DeepSeek peak/off-peak holiday overrides |

### Exact cost model

DSH provider usage already separates the four billed buckets. Super DSH does not guess from characters:

```text
cost = uncachedInput × inputRate
     + cacheRead × cacheReadRate
     + cacheWrite × cacheWriteRate
     + output × outputRate
```

DeepSeek peak/off-peak pricing, all Kimi routes, cache savings, and sources are documented in [docs/PRICING.md](docs/PRICING.md). The full table lives in `lib/pricing.js`.

### Auto-tune

On first start (and when the hardware/model/session-size fingerprint changes), Super DSH picks:

- whether indexing pays for itself;
- chapter size and sampled window;
- max AI calls;
- the already-verified current route for indexing (avoids switching to a free route with expired credentials);
- low reasoning for index calls;
- a fixed minimal archive card to protect prompt-cache prefixes;
- a 12k default read cap.

Runtime toggles are persisted in `$DSH_HOME/super-dsh/settings.json`.

---

## PowerShell 7

DSH's `dsh-pwsh-local` resolves:

1. configured `pwshPath`
2. the plugin's portable runtime under `$DSH_HOME/super-dsh/runtime/pwsh/7.7.0`
3. `C:\Program Files\PowerShell\7\pwsh.exe`
4. `pwsh.exe` on PATH
5. Windows PowerShell 5.1 (fallback)

Super DSH prepends the portable directory to the Host process PATH and rebinds an already-constructed `dsh-pwsh-local` executor to 7.x, so no administrator rights or GUI restart are required.

Install from the console or manually:

```powershell
winget install --id Microsoft.PowerShell --exact
```

Super DSH does not provide a shell tool that bypasses DSH's sandbox; real commands still use the built-in `pwsh` tool and its policy.

---

## Development

```powershell
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

Structure:

```text
index.js              Host entry
client.js             Web console (single-file Client module)
lib/core.js           Pure extraction/chaptering/cost helpers
lib/indexer.js        Archive engine, AI/fallback, Super Agent
lib/source.js         Live + persisted Session reads
lib/store.js          Atomic JSON storage
lib/pricing.js        Official price book (peak/off-peak/cache)
lib/autotune.js       Machine/DSH auto-tune
lib/usage.js          Usage ledger, exact cost and alerts
lib/powershell.js     PowerShell 7 detection/provisioning
```

---

## Limitations

- Summaries are lossy; use `read` for exact evidence.
- Cost is an estimate from the local price table, not a provider invoice.
- Only calls passing through this DSH instance are observed.
- Very long Sessions are sampled in the middle; raw events remain complete.
- Super Agent shares archives, not a new agent runtime; use DSH `subagent` for that.
- Auto-indexing consumes tokens; it has no spend budget, but is bounded by per-refresh call caps and the auto-index switch. Context/output/concurrency default to the platform maximum when set to 0.

---

## TRYING series

Part of the **TRYING** product family. The orange diagonal mark and “TRYING MORE INTERESTING” wordmark identify the series.

The appreciation QR code appears **only inside the plugin console** (About tab), never in this README or the repository landing page. It exists solely to offset token costs for a non-profit, AI-assisted project; suggested amount is 1–6 CNY, voluntary.

---

## License

MIT. See [LICENSE](LICENSE).

Super DSH is not an official DeepSeek product and does not modify model weights or provider billing.
