# ExcaliburII

Lean, zero-dependency, stateless GitHub Copilot passthrough proxy on Bun.

No protocol translation, no payload inspection or mutation, no config files on disk, no SQLite, and no telemetry. Request bodies and SSE responses stream straight through untouched.

## Routing

`GET /` serves an unauthenticated healthcheck (`200 "Server running"`).

All other paths require `Authorization: Bearer <API_KEY>` or `x-api-key: <API_KEY>` and forward method, query string, headers, and raw body stream straight to the resolved Copilot endpoint with minimal `/v1` path reconciliation:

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

The upstream Copilot host (`individual`, `business`, or `enterprise`) is auto-detected directly from the `/copilot_internal/v2/token` exchange response.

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

## Acknowledgements

Inspired by [ericc-ch/copilot-api](https://github.com/ericc-ch/copilot-api) under the MIT Licence.
