# Architecture

Super DSH is one Cordis bundle with a Host half (`index.js` + `lib/`) and a browser half (`client.js`). Everything durable is derived from the DSH Session log; the plugin never appends to that log.

## 1. Data flow

```text
Session log / live Session
        │  source.read()
        ▼
extractComponents()  ── user / assistant / tool-call / tool-result / command
        │
        ├─ shadowed seq filter (surfaceOp.replace)
        ▼
indexComponents()   ── cap to maxSessionChars, keep user + commands + errors,
        │              sample assistant prose across the timeline
        ▼
chapterize()        ── user boundaries + chapterChars
        │
        ├─ AI summarize chapter  ── strict JSON, quote verification
        └─ heuristic fallback
        ▼
normalizeProjectSummary() / heuristicProjectSummary()
        ▼
index/<sessionId>.json
        │
        ├─ runtime context card (per Agent, dynamic systemPrompt.context)
        ├─ super_context tool
        └─ /super-dsh/api HTTP
```

## 2. Why this is not destructive compression

The Session log is append-only and authoritative. `index/*.json` stores only:

- `project`: project-level summary, key points, parts;
- `chapters[]`: seq range, turn range, hash, title, summary, preview;
- `commands[]`: exact command strings and seq;
- `answers[]`: exact quoted substrings and chapter id.

`read` re-opens the source log and reconstructs messages from events. A deleted archive is disposable. A corrupt cache is ignored and rebuilt.

## 3. Event extraction

`lib/core.js#extractComponents` handles:

| Event | Treatment |
|---|---|
| `user/message` | Only `source.kind === "user"`; text blocks; clips 6k |
| `assistant/message` | `message.content` text blocks; reasoning ignored; clips 8k |
| `tool/call` | name + `arguments.command`, `cmd`, or `code`; exact command preserved |
| `tool/result` | text, clips 2.2k (errors 5k) |
| `command/run` | slash command line |
| `turn/start`, `step/start` | turn/step bookkeeping |
| everything else | ignored (headers, streams, internal bookkeeping) |

`surfaceOp.replace` ranges are collected first and their source seqs are omitted, so compaction does not cause the same content to appear twice.

## 4. Chaptering and sampling

- A chapter accumulates components until `chapterChars` or a user-message boundary.
- Stable hashes allow old summaries to be reused when boundaries do not change.
- `indexComponents` keeps all user messages, all tool calls, all errors, plus a uniform sample of ordinary assistant/tool prose. The newest assistant answer is always kept.
- Sampling is disclosed as `sampled: true` and `omittedChars`; raw reading is unaffected.

## 5. AI summary contract

Two prompts only:

1. **Chapter**: title, 120–260-character summary, 3–6 key points, exact commands, exact answer quotes.
2. **Project**: 250–500-character project summary, 5–10 key points, 2–6 parts mapping to chapter ids.

Hardening:

- JSON extraction tolerates fences and surrounding prose.
- Unknown chapter ids in `parts` are discarded.
- Commands must match an extracted command prefix.
- Quotes must be exact substrings of the chapter text.
- Any failure produces a heuristic summary and `degraded: true`.
- There is no daily budget feature. `maxChapterCalls` bounds each refresh; context/output/concurrency are user settings with `0` meaning the platform maximum.
- Index calls use the lowest supported reasoning effort; this cuts reasoning tokens without changing the archive schema.
- Tool output larger than `toolOutputPreview` (default 600, auto-tune 400) is reduced to a preview; errors keep 1.8k. Exact output is still available through `read`.
- The archive card is a fixed, tiny pointer by default (`contextCardMode: minimal`), so it does not rewrite the prompt prefix and invalidate provider cache.

## 6. Incremental indexing

`ContextIndexer.componentCache` stores the parsed component prefix per Session. Since the log is append-only, a new refresh parses only `events.slice(cached.eventCount)`. A seq mismatch or a new replacement event invalidates the cache.

Chapter summaries are reused by `hash`; only new or changed chapters call the model. The project summary is regenerated when any chapter changed.

## 7. Runtime context injection

On `agent/created`, the Host registers a `systemPrompt.context` on `agent.ctx`:

```text
name: super-dsh:archive
order: 9100
text: () => indexer.contextCard(agent.session.header.id)
```

The function is evaluated at assembly, so a fresh index appears without reloading the plugin. The card contains the project summary (≤720 chars), five key points, a truncated TOC, and a group hint. It is intentionally small; detailed reads go through `super_context`.

A global `systemPrompt.section` at order `9200` explains the five-layer reading protocol.

## 8. Super Agent groups

`groups.json`:

```json
{
  "version": 1,
  "groups": [
    {
      "id": "grp-1a2b3c4d",
      "name": "KARDS site",
      "members": ["session-a", "session-b"],
      "note": "",
      "createdAt": 0,
      "updatedAt": 0
    }
  ]
}
```

`groupView()` joins member project summaries and chapter TOCs. Raw reads remain keyed by `sessionId`; the group never creates a synthetic merged Session.

## 9. API usage ledger

`ctx.on('llm/stream')` wraps every model call. It sees `options.sessionId`, `provider`, `model`, `purpose`, and every `usage` chunk. It records only counts, route, timing, and status — never prompts or outputs.

The four usage buckets are kept separate (`input`, `cacheRead`, `cacheWrite`, `output`), because providers bill cache hits at a different rate. `reasoningTokens` is a subset of output and is never added twice. `lib/pricing.js` resolves the official rate at the call timestamp, including DeepSeek's peak/off-peak schedule. The ledger also derives `cacheSavingsUsd` by repricing all prompt tokens at the miss rate and comparing.

The `tokenUsage` projection from `ctx.sessionProjections.stateOf(session, 'tokenUsage')` is the DSH-side exact fold. The dashboard shows it beside the plugin ledger; the delta is labeled as pre-install / other-instance / unobserved, not as a leak.

## 9a. Auto-tune

`lib/autotune.js` reads CPU, RAM, disk, DSH model routes/context windows, session sizes, and cache hit rate, then chooses indexing and read settings. `index.js` applies the recommendation after startup when `autoTune` is enabled and the hardware/model/session-size fingerprint changed. It starts auto-indexing from a modest ~4k-character history so the composer savings meter becomes useful early; very short sessions stay off. Indexing stays on the verified current route by default. Indexing stays on the verified current route by default; a nominally free route is not selected just because its catalog price is zero, because a missing/expired credential would produce AUTH failures and force heuristic archives.

`usage.json`:

```json
{
  "version": 1,
  "startedAt": 0,
  "days": { "2026-11-28": { "calls": 0, "input": 0, "costUsd": 0 } },
  "calls": [],
  "official": { "date": "2026-11-28", "amountUsd": null, "note": "" }
}
```

Day aggregates survive; the recent-call list is capped at 600. Writes are debounced 1.2 s and serialized per file.

## 10. API route

`/super-dsh` is a `webServer` prefix route:

- `GET /super-dsh/api/dashboard?sessionId=…`
- `POST /super-dsh/api/action` with `content-type: application/json`
- `GET /super-dsh/asset/trying-logo`
- `GET /super-dsh/asset/reward`

CSRF defenses:

- POST requires JSON content type (cross-origin browser POST triggers a preflight that this route does not answer with CORS).
- `Origin`, when present, must match the request host or a loopback host.
- Responses use `no-store` and `nosniff`.
- No secrets are returned. Dashboard data is summaries, metadata, and usage aggregates.

## 11. PowerShell 7 rebinding

The shipped `dsh-pwsh-local` executor resolves `pwsh` at construction and caches `resolvedPwshPath`. A plugin loaded later cannot switch it by only changing `process.env.PATH`, because the executor is already constructed.

Super DSH therefore does both:

1. Prepends `$DSH_HOME/super-dsh/runtime/pwsh/7.7.0` to `process.env.PATH` at plugin activation.
2. Rebinds the live executor's `resolvedPwshPath` to the portable executable (and keeps `declaredPwshPath` in sync) through the optional `shell` service.

The result is verified by the built-in `pwsh` tool reporting `PSVersion 7.7.0` / `PSEdition Core`. If the executor shape changes in a future DSH release, the plugin logs a warning rather than failing activation, and the PATH fallback still applies to newly constructed executors.

## 12. Persistence and failure behavior

- `JsonStore` writes `*.tmp-<pid>-<rand>` then renames.
- Same-name writes are chained.
- A failed or corrupt index read returns `null`; the next refresh overwrites it.
- Plugin unload clears auto timers and flushes the ledger.
- The plugin never deletes Session files.

## 13. Known constraints

- The archive is only as good as the model summary; exact evidence is always L4.
- Long Sessions are sampled; the `sampled` flag is surfaced.
- Cost estimation depends on a user-maintained price table.
- The API only sees LLM calls that pass through this Host.
- PowerShell provisioning depends on winget and network access.

