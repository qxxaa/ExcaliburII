import { describe, expect, test } from "bun:test"

import type { AppConfig } from "../src/lib/config"
import { createLogger } from "../src/lib/logger"
import { resolveUpstreamPath } from "../src/lib/passthrough"
import { createServer } from "../src/server"

const baseConfig: AppConfig = {
  ghToken: "ghu_testToken",
  apiKey: "excalibur-local-key",
  port: 4141,
  vscodeVersion: "1.144.0",
  copilotChatVersion: "0.72.0",
  logLevel: "silent",
}

const requestApp = (
  app: { fetch: (req: Request) => Promise<Response> },
  path: string,
  init?: RequestInit,
): Promise<Response> => app.fetch(new Request(`http://excalibur${path}`, init))

describe("resolveUpstreamPath", () => {
  test("strips /v1 for root Copilot routes while preserving /v1 on messages and images", () => {
    expect(resolveUpstreamPath("/v1/models")).toBe("/models")
    expect(resolveUpstreamPath("/models")).toBe("/models")
    expect(resolveUpstreamPath("/v1/embeddings")).toBe("/embeddings")
    expect(resolveUpstreamPath("/embeddings")).toBe("/embeddings")
    expect(resolveUpstreamPath("/v1/chat/completions")).toBe("/chat/completions")
    expect(resolveUpstreamPath("/chat/completions")).toBe("/chat/completions")
    expect(resolveUpstreamPath("/v1/responses")).toBe("/responses")
    expect(resolveUpstreamPath("/responses")).toBe("/responses")
    expect(resolveUpstreamPath("/v1/responses/compact")).toBe(
      "/responses/compact",
    )

    expect(resolveUpstreamPath("/v1/messages")).toBe("/v1/messages")
    expect(resolveUpstreamPath("/messages")).toBe("/v1/messages")
    expect(resolveUpstreamPath("/v1/messages/count_tokens")).toBe(
      "/v1/messages/count_tokens",
    )
    expect(resolveUpstreamPath("/messages/count_tokens")).toBe(
      "/v1/messages/count_tokens",
    )

    expect(resolveUpstreamPath("/v1/images/generations")).toBe(
      "/v1/images/generations",
    )
    expect(resolveUpstreamPath("/images/generations")).toBe(
      "/v1/images/generations",
    )
    expect(resolveUpstreamPath("/v1/images/edits")).toBe("/v1/images/edits")

    expect(resolveUpstreamPath("/v1/future/endpoint")).toBe("/future/endpoint")
    expect(resolveUpstreamPath("/future/endpoint")).toBe("/future/endpoint")
  })
})

describe("createServer wildcard passthrough contract", () => {
  test("GET / healthcheck succeeds without authentication and stays out of request logs", async () => {
    const infoLogs: string[] = []
    const app = createServer({
      config: baseConfig,
      logger: {
        debug: () => {},
        info: (msg) => infoLogs.push(msg),
        error: () => {},
      },
      tokenManager: {
        getCredentials: () => ({
          copilotToken: "tid=jwt",
          copilotApiUrl: "https://api.individual.githubcopilot.com",
        }),
        notifyUpstreamAuthFailure: async () => {},
      },
      fetchImpl: async () => {
        throw new Error("Healthcheck must not call upstream")
      },
    })

    const res = await requestApp(app, "/")
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("Server running")
    expect(infoLogs).toEqual([])
  })

  test("enforces API_KEY across all non-healthcheck paths and methods", async () => {
    const app = createServer({
      config: baseConfig,
      logger: createLogger("silent"),
      tokenManager: {
        getCredentials: () => ({
          copilotToken: "tid=jwt",
          copilotApiUrl: "https://api.individual.githubcopilot.com",
        }),
        notifyUpstreamAuthFailure: async () => {},
      },
      fetchImpl: async () => {
        throw new Error("Unauthorized call must not reach upstream")
      },
    })

    const paths: Array<[string, string]> = [
      ["POST", "/"],
      ["GET", "/models"],
      ["GET", "/v1/models"],
      ["POST", "/embeddings"],
      ["POST", "/v1/embeddings"],
      ["POST", "/chat/completions"],
      ["POST", "/v1/chat/completions"],
      ["POST", "/responses"],
      ["POST", "/v1/responses"],
      ["POST", "/messages"],
      ["POST", "/v1/messages"],
      ["POST", "/v1/images/generations"],
      ["GET", "/v1/unknown/future-route"],
    ]

    for (const [method, path] of paths) {
      const res = await requestApp(app, path, { method })
      expect(res.status).toBe(401)
    }
  })

  test("forwards known and arbitrary routes to exact upstream Copilot paths without mutating raw bytes", async () => {
    const seenRequests: Array<{
      url: string
      method: string
      rawBody: Uint8Array
      headers: Headers
    }> = []

    const app = createServer({
      config: baseConfig,
      logger: createLogger("silent"),
      tokenManager: {
        getCredentials: () => ({
          copilotToken: "tid=copilot-live",
          copilotApiUrl: "https://api.individual.githubcopilot.com",
        }),
        notifyUpstreamAuthFailure: async () => {},
      },
      fetchImpl: async (input, init) => {
        const rawBytes = init?.body
          ? new Uint8Array(
              await new Response(init.body as BodyInit).arrayBuffer(),
            )
          : new Uint8Array()
        seenRequests.push({
          url: String(input),
          method: init?.method ?? "GET",
          rawBody: rawBytes,
          headers: new Headers(init?.headers),
        })
        return new Response('{"upstream":true}', {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      },
    })

    const weirdRawPayload = new TextEncoder().encode(
      '{  "model" : "claude-sonnet-4-5-20250929", "unparsed_trailing": [1, 2, 3] ,  not-even-valid-json!!!',
    )

    const cases: Array<{
      method: "GET" | "POST"
      inbound: string
      expectedUpstream: string
    }> = [
      {
        method: "GET",
        inbound: "/v1/models?filter=chat",
        expectedUpstream:
          "https://api.individual.githubcopilot.com/models?filter=chat",
      },
      {
        method: "GET",
        inbound: "/models",
        expectedUpstream: "https://api.individual.githubcopilot.com/models",
      },
      {
        method: "POST",
        inbound: "/v1/embeddings",
        expectedUpstream: "https://api.individual.githubcopilot.com/embeddings",
      },
      {
        method: "POST",
        inbound: "/v1/chat/completions",
        expectedUpstream:
          "https://api.individual.githubcopilot.com/chat/completions",
      },
      {
        method: "POST",
        inbound: "/v1/responses",
        expectedUpstream: "https://api.individual.githubcopilot.com/responses",
      },
      {
        method: "POST",
        inbound: "/v1/messages",
        expectedUpstream:
          "https://api.individual.githubcopilot.com/v1/messages",
      },
      {
        method: "POST",
        inbound: "/messages",
        expectedUpstream:
          "https://api.individual.githubcopilot.com/v1/messages",
      },
      {
        method: "POST",
        inbound: "/v1/images/generations",
        expectedUpstream:
          "https://api.individual.githubcopilot.com/v1/images/generations",
      },
      {
        method: "POST",
        inbound: "/v1/responses/compact",
        expectedUpstream:
          "https://api.individual.githubcopilot.com/responses/compact",
      },
    ]

    for (const c of cases) {
      const res = await requestApp(app, c.inbound, {
        method: c.method,
        headers: {
          Authorization: "Bearer excalibur-local-key",
          "Content-Type": "application/json",
        },
        ...(c.method === "POST" ? { body: weirdRawPayload } : {}),
      })
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('{"upstream":true}')
    }

    expect(seenRequests.length).toBe(cases.length)
    cases.forEach((c, idx) => {
      const seen = seenRequests[idx]!
      expect(seen.url).toBe(c.expectedUpstream)
      expect(seen.method).toBe(c.method)
      expect(seen.headers.get("authorization")).toBe("Bearer tid=copilot-live")
      if (c.method === "POST") {
        expect(seen.rawBody).toEqual(weirdRawPayload)
      } else {
        expect(seen.rawBody.byteLength).toBe(0)
      }
    })
  })

  test("streams SSE chunks straight through without buffering or rewriting", async () => {
    const chunks = [
      'event: response.created\ndata: {"id":"resp_1"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"Hello"}\n\n',
      "data: [DONE]\n\n",
    ]

    const app = createServer({
      config: baseConfig,
      logger: createLogger("silent"),
      tokenManager: {
        getCredentials: () => ({
          copilotToken: "tid=copilot-live",
          copilotApiUrl: "https://api.individual.githubcopilot.com",
        }),
        notifyUpstreamAuthFailure: async () => {},
      },
      fetchImpl: async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder()
            for (const chunk of chunks) {
              controller.enqueue(encoder.encode(chunk))
            }
            controller.close()
          },
        })
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "x-request-id": "upstream-req-99",
          },
        })
      },
    })

    const res = await requestApp(app, "/v1/responses", {
      method: "POST",
      headers: {
        "x-api-key": "excalibur-local-key",
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: '{"model":"gpt-6-luna","stream":true}',
    })

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe(
      "text/event-stream; charset=utf-8",
    )
    expect(res.headers.get("x-request-id")).toBe("upstream-req-99")
    expect(await res.text()).toBe(chunks.join(""))
  })

  test("passes upstream 4xx/5xx status and body verbatim and triggers auth refresh on 401/403", async () => {
    let authFailureCount = 0

    const app = createServer({
      config: baseConfig,
      logger: createLogger("silent"),
      tokenManager: {
        getCredentials: () => ({
          copilotToken: "tid=expired",
          copilotApiUrl: "https://api.individual.githubcopilot.com",
        }),
        notifyUpstreamAuthFailure: async () => {
          authFailureCount += 1
        },
      },
      fetchImpl: async (input) => {
        const url = String(input)
        if (url.endsWith("/responses")) {
          return new Response(
            '{"error":{"message":"input item does not belong to this connection"}}',
            { status: 401, headers: { "content-type": "application/json" } },
          )
        }
        if (url.endsWith("/v1/messages")) {
          return new Response("forbidden", {
            status: 403,
            headers: { "content-type": "text/plain" },
          })
        }
        return new Response('{"error":"invalid_model"}', {
          status: 400,
          headers: { "content-type": "application/json" },
        })
      },
    })

    const res400 = await requestApp(app, "/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer excalibur-local-key" },
      body: "{}",
    })
    expect(res400.status).toBe(400)
    expect(await res400.text()).toBe('{"error":"invalid_model"}')
    expect(authFailureCount).toBe(0)

    const res401 = await requestApp(app, "/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer excalibur-local-key" },
      body: "{}",
    })
    expect(res401.status).toBe(401)
    expect(await res401.text()).toBe(
      '{"error":{"message":"input item does not belong to this connection"}}',
    )
    expect(authFailureCount).toBe(1)

    const res403 = await requestApp(app, "/v1/messages", {
      method: "POST",
      headers: { "x-api-key": "excalibur-local-key" },
      body: "{}",
    })
    expect(res403.status).toBe(403)
    expect(await res403.text()).toBe("forbidden")
    expect(authFailureCount).toBe(2)
  })

  test("propagates client AbortSignal to upstream fetch", async () => {
    let upstreamAborted = false

    const app = createServer({
      config: baseConfig,
      logger: createLogger("silent"),
      tokenManager: {
        getCredentials: () => ({
          copilotToken: "tid=live",
          copilotApiUrl: "https://api.individual.githubcopilot.com",
        }),
        notifyUpstreamAuthFailure: async () => {},
      },
      fetchImpl: async (_input, init) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              upstreamAborted = true
              reject(new DOMException("Aborted", "AbortError"))
            },
            { once: true },
          )
        })
      },
    })

    const ac = new AbortController()
    const pending = requestApp(app, "/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer excalibur-local-key" },
      body: '{"stream":true}',
      signal: ac.signal,
    })

    setTimeout(() => ac.abort(), 10)
    const res = await pending
    expect(upstreamAborted).toBe(true)
    expect(res.status).toBe(499)
  })
})
