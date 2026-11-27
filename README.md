# ExcaliburII

Lean, stateless GitHub Copilot passthrough proxy on Bun and Hono.

No protocol translation, no payload mutation, no config files on disk, no SQLite, and no telemetry. Request bodies and SSE responses stream straight through untouched.

## Routes

| Inbound Route | Upstream Copilot Path | Auth |
|---|---|---|
| `GET /` | *(local healthcheck)* | Public |
| `GET /models`, `/v1/models` | `GET /models` | `API_KEY` |
| `POST /embeddings`, `/v1/embeddings` | `POST /embeddings` | `API_KEY` |
| `POST /chat/completions`, `/v1/chat/completions` | `POST /chat/completions` | `API_KEY` |
| `POST /responses`, `/v1/responses` | `POST /responses` | `API_KEY` |
| `POST /messages`, `/v1/messages` | `POST /v1/messages` | `API_KEY` |

Inbound requests authenticate with either `Authorization: Bearer <API_KEY>` or `x-api-key: <API_KEY>`.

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

Route layout inspired by [ericc-ch/copilot-api](https://github.com/ericc-ch/copilot-api) under the MIT Licence.
