# Contributing

Thanks for improving Super DSH.

## Development

```powershell
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

No build step is required. `client.js` is a plain DSH Client module that obtains React from the browser module table.

## Design rules

1. **Never append to a Session log.** The archive is a derived cache.
2. **Lossless first.** Commands and quoted answers must be exact source substrings; summaries may be lossy but must disclose it.
3. **No secret collection.** Do not log prompts, outputs, API keys, or credential values.
4. **Bound cost.** Any new model call must respect `dailyBudgetUsd`, `maxChapterCalls`, and the auto-index off switch.
5. **Theme tokens only.** Client UI must use `--dsw-alias-*` tokens for surfaces and text; literal colors are reserved for the TRYING artwork.
6. **No raw DOM side effects.** Register through slots; do not attach a second app or write outside the component.

## Pull requests

- Keep changes focused.
- Add or update tests for pure logic in `lib/`.
- Update `README.zh-CN.md` and `README.md` when behavior or configuration changes.
- Do not add the appreciation QR code to README or promotional surfaces; it belongs only in the plugin console.
- By contributing, you agree your work is licensed under MIT.
