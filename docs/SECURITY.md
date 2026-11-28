# Security

## Threat model

Super DSH runs inside the DSH Host process with the user's authority. Its main risks are:

1. **Prompt injection in archived content** — a Session may contain adversarial text. The archive prompt tells the model to treat the transcript as data, but no prompt can make that absolute. The model still has whatever tools DSH grants it.
2. **Sensitive data in summaries** — archives retain commands and quotes. Protect the data directory.
3. **API route abuse** — a malicious local page could try to POST actions. The route requires JSON and checks Origin; it never returns secrets.
4. **PowerShell provisioning** — installing software changes the machine. It is explicitly user-initiated from the console and uses winget.
5. **Cost** — automatic indexing calls the model. It has no spend budget; it is bounded by the per-refresh call cap and the global off switch. Context/output/concurrency default to the platform maximum when set to 0.

## What the plugin does not do

- It does not bypass DSH's sandbox or permission policy. It does not register a shell tool.
- It does not read API keys or credential stores.
- It does not upload archives to a Super DSH server (there is none).
- It does not append events to Session logs.
- It does not silently install PowerShell.

## API route hardening

- `POST /super-dsh/api/action` requires `content-type: application/json`.
- Requests with an `Origin` header must match the request host or a loopback host.
- No CORS headers are emitted; cross-origin browser reads are blocked.
- Responses are `no-store` and `nosniff`.
- Request bodies are capped at 1 MB.
- Errors are returned as structured JSON without stack traces.

The route is intended for the authenticated local DSH Web UI. Do not expose the DSH port to an untrusted network.

## Cost and anomaly guidance

The ledger is a local observation, not a billing authority. If the provider's official bill is higher than the ledger and the gap cannot be explained by other devices or other software, rotate the API key in the provider console immediately.

## Reporting a vulnerability

Open a private security advisory on the GitHub repository, or contact the maintainer listed there. Do not include real API keys, Session logs, or personal data in a public issue.
