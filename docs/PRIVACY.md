# Privacy

Super DSH is local-first. It has no server, telemetry endpoint, analytics SDK, or account system.

## What stays local

- Session archives (`$DSH_HOME/super-dsh/index/*.json`)
- Super Agent groups (`groups.json`)
- API usage ledger (`usage.json`)
- Console settings (`settings.json`)
- Plugin logs (whatever DSH itself logs)

## What leaves the machine

Only indexing requests. To write summaries, Super DSH sends a **bounded excerpt of the selected Session** to the configured model provider through DSH's `ctx.llm.stream`. The excerpt includes user/assistant text, tool calls, and tool outputs, clipped and possibly sampled.

- No request is sent unless auto-index runs or the user clicks **Build archive**.
- The provider is the same one DSH already uses for the current model; DSH's credential handling applies.
- Prompts are not logged by this plugin.
- The API ledger stores only metadata (provider, model, session id, token counts, cost estimate, status). It never stores prompt text or model output.

## Sensitive data in archives

Archives contain summaries, exact commands, and quoted answers. They can contain paths, names, URLs, or fragments of source code. Treat `index/*.json` as sensitive as the Session log itself.

The AI prompt explicitly asks the model to replace API keys, passwords, tokens, and cookies with `[已脱敏]`. This is best-effort, not a guarantee. Review archives before sharing or committing them.

## What is never collected

- API keys or credentials
- Full prompts or full model responses
- Browsing history
- Files outside the selected Session
- Other applications' network traffic

## Deleting data

- Delete `$DSH_HOME/super-dsh/index/` to remove all archives.
- Delete `$DSH_HOME/super-dsh/usage.json` to remove the local ledger.
- Delete the entire `$DSH_HOME/super-dsh/` directory to reset the plugin.
- Uninstalling the plugin does not delete the data directory automatically; remove it manually if desired.

Session logs themselves are managed by DSH, not by this plugin.
