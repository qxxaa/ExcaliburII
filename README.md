# ExcaliburII

Deliberately minimal, opinionated, zero-dependency GitHub Copilot passthrough proxy on Bun (~13 KB bundled).

`ExcaliburII` is a blind authentication and streaming pipe - nothing more. There is no protocol translation, no payload inspection or mutation, no config file on disk, no SQLite, no usage tracking, no web portal, and no telemetry.

If you need cross-protocol translation (`Chat Completions` <-> `Responses` <-> `Anthropic Messages`), OAuth token minting, schema/model normalisation, or usage tracking, use **[Excalibur (`qxxaa/excalibur`)](https://github.com/qxxaa/excalibur)** instead.

## Design Assumptions (No Helping Hand)

1. **Bring your own `ghu_*` token:** There is no device-code login or token-minting facility here. You must mint your GitHub user-to-server token (`ghu_*`) elsewhere and pass it via `GH_TOKEN`. Non-`ghu_` tokens are rejected on startup.
2. **Clients must send valid native requests:** Your client is expected to target the right endpoint and form valid payloads for the model it calls. `ExcaliburII` does not read, repair, normalise, or translate JSON bodies - bytes go upstream untouched, and upstream errors come back untouched.
3. **Stateless by construction:** All configuration lives in environment variables. The container runs cleanly with a read-only root filesystem (`--read-only`) and zero volumes.

## Routing

`GET /` serves an unauthenticated healthcheck (`200 "Server running"`), omitted from request logs.

All other paths require `Authorization: Bearer <API_KEY>` or `x-api-key: <API_KEY>` and forward method, query string, allowed caller headers, and raw body stream straight to the auto-detected Copilot host:

| Inbound Path | Upstream Copilot Path |
|---|---|
| `GET /` | *(local healthcheck)* |
| `/messages*`, `/v1/messages*` | `/v1/messages*` |
| `/images*`, `/v1/images*` | `/v1/images*` |
| `/v1/<path>` *(e.g. `/v1/responses`, `/v1/chat/completions`, `/v1/embeddings`, `/v1/models`)* | `/<path>` |
| `/<path>` | `/<path>` |

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `GH_TOKEN` | Yes | - | GitHub user-to-server token (`ghu_*`) exchanged for short-lived Copilot bearer tokens |
| `API_KEY` | Yes | - | Inbound bearer secret verified in constant time |
| `PORT` | No | `4141` | HTTP listen port |
| `VSCODE_VERSION` | No | `1.144.0` | `Editor-Version` header version (`vscode/<ver>`) |
| `COPILOT_CHAT_VERSION` | No | `0.72.0` | `Editor-Plugin-Version` and `User-Agent` version |
| `LOG_LEVEL` | No | `info` | `silent` \| `error` \| `info` \| `debug` |
| `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` | No | - | Consumed natively by Bun `fetch` |

The upstream Copilot host (`individual`, `business`, or `enterprise`) is auto-detected from GitHub's `/copilot_internal/v2/token` response and refreshed in the background before expiry.

## Quick Start

```bash
docker run -d \
  --name excalibur-ii \
  --read-only \
  -p 4141:4141 \
  -e GH_TOKEN="ghu_..." \
  -e API_KEY="your-local-secret" \
  ghcr.io/qxxaa/excaliburii:latest
```

## Licence

[MIT](./LICENSE) - do whatever you want with it, though I don't recommend adding more features since other proxies already do that very well. PRs for bug fixes are always welcome.
