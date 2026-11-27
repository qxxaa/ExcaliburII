import { afterAll, beforeAll, describe, expect, test } from "bun:test"

import { parseConfig } from "../src/lib/config"
import { createLogger } from "../src/lib/logger"
import { TokenManager } from "../src/lib/token"
import { createServer } from "../src/server"

describe("live TCP Bun.serve end-to-end passthrough", () => {
  let upstreamServer: ReturnType<typeof Bun.serve>
  let proxyServer: ReturnType<typeof Bun.serve>
  let tokenManager: TokenManager
  let lastUpstreamPath = ""
  let lastUpstreamBody = ""
  let lastUpstreamHeaders: Headers = new Headers()

  beforeAll(async () => {
    upstreamServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const url = new URL(req.url)
        lastUpstreamPath = `${url.pathname}${url.search}`
        lastUpstreamHeaders = req.headers
        lastUpstreamBody = req.method === "POST" ? await req.text() : ""

        if (url.pathname === "/responses") {
          const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
              const enc = new TextEncoder()
              controller.enqueue(enc.encode('data: {"chunk":1}\n\n'))
              await Bun.sleep(5)
              controller.enqueue(enc.encode("data: [DONE]\n\n"))
              controller.close()
            },
          })
          return new Response(stream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          })
        }

        return Response.json({ path: url.pathname, ok: true })
      },
    })

    const upstreamOrigin = `http://127.0.0.1:${upstreamServer.port}`
    const config = parseConfig({
      GH_TOKEN: "ghu_liveSocketTest",
      API_KEY: "socket-secret",
      LOG_LEVEL: "silent",
    })
    const logger = createLogger("silent")

    tokenManager = new TokenManager({
      config,
      logger,
      fetchImpl: async () =>
        Response.json({
          token: "tid=socket-jwt",
          expires_at: Math.floor(Date.now() / 1000) + 1800,
          endpoints: { api: upstreamOrigin },
        }),
    })
    await tokenManager.initialize()

    const app = createServer({ config, tokenManager, logger })
    proxyServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: app.fetch,
      idleTimeout: 255,
    })
  })

  afterAll(async () => {
    tokenManager.stop()
    await proxyServer.stop(true)
    await upstreamServer.stop(true)
  })

  test("serves unauthenticated healthcheck and streams real TCP POST /v1/responses byte-for-byte", async () => {
    const proxyOrigin = `http://127.0.0.1:${proxyServer.port}`

    const health = await fetch(`${proxyOrigin}/`)
    expect(health.status).toBe(200)
    expect(await health.text()).toBe("Server running")

    const unauth = await fetch(`${proxyOrigin}/v1/responses`, { method: "POST" })
    expect(unauth.status).toBe(401)
    await unauth.text()

    const exactPayload = '{"model":"gpt-6-luna","input":"speedrun","stream":true}'
    const streamed = await fetch(`${proxyOrigin}/v1/responses`, {
      method: "POST",
      headers: {
        Authorization: "Bearer socket-secret",
        "Content-Type": "application/json",
        "Copilot-Vision-Request": "true",
      },
      body: exactPayload,
    })

    expect(streamed.status).toBe(200)
    expect(streamed.headers.get("content-type")).toBe("text/event-stream")
    expect(await streamed.text()).toBe('data: {"chunk":1}\n\ndata: [DONE]\n\n')
    expect(lastUpstreamPath).toBe("/responses")
    expect(lastUpstreamBody).toBe(exactPayload)
    expect(lastUpstreamHeaders.get("authorization")).toBe("Bearer tid=socket-jwt")
    expect(lastUpstreamHeaders.get("copilot-vision-request")).toBe("true")
    expect(lastUpstreamHeaders.get("x-github-api-version")).toBe("2026-08-01")
  })
})
