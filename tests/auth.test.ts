import { describe, expect, test } from "bun:test"
import { Hono } from "hono"

import { createAuthMiddleware, verifyApiKey } from "../src/lib/auth"

describe("verifyApiKey", () => {
  test("matches identical keys and rejects missing, shorter, longer, or differing keys", () => {
    expect(verifyApiKey("my-secret-key", "my-secret-key")).toBe(true)
    expect(verifyApiKey("my-secret-key", "my-secret-keY")).toBe(false)
    expect(verifyApiKey("my-secret-key", "short")).toBe(false)
    expect(
      verifyApiKey("my-secret-key", "my-secret-key-with-extra-suffix"),
    ).toBe(false)
    expect(verifyApiKey("my-secret-key", "")).toBe(false)
    expect(verifyApiKey("my-secret-key", undefined)).toBe(false)
    expect(verifyApiKey("my-secret-key", null)).toBe(false)
  })
})

describe("createAuthMiddleware", () => {
  const buildApp = () => {
    const app = new Hono()
    app.use("/v1/*", createAuthMiddleware(() => "top-secret"))
    app.get("/v1/models", (c) => c.json({ ok: true }))
    return app
  }

  test("accepts valid Authorization Bearer token (case-insensitive scheme)", async () => {
    const app = buildApp()

    const res1 = await app.request("/v1/models", {
      headers: { Authorization: "Bearer top-secret" },
    })
    expect(res1.status).toBe(200)

    const res2 = await app.request("/v1/models", {
      headers: { authorization: "bearer   top-secret  " },
    })
    expect(res2.status).toBe(200)
  })

  test("accepts valid x-api-key header for Anthropic SDK compatibility", async () => {
    const app = buildApp()
    const res = await app.request("/v1/models", {
      headers: { "x-api-key": "top-secret" },
    })
    expect(res.status).toBe(200)
  })

  test("rejects missing or invalid credentials with 401 JSON error", async () => {
    const app = buildApp()

    const missing = await app.request("/v1/models")
    expect(missing.status).toBe(401)
    expect(await missing.json()).toEqual({
      error: {
        message: "Unauthorized",
        type: "authentication_error",
      },
    })

    const wrongBearer = await app.request("/v1/models", {
      headers: { Authorization: "Bearer wrong-key" },
    })
    expect(wrongBearer.status).toBe(401)

    const wrongScheme = await app.request("/v1/models", {
      headers: { Authorization: "Basic top-secret" },
    })
    expect(wrongScheme.status).toBe(401)

    const wrongXApiKey = await app.request("/v1/models", {
      headers: { "x-api-key": "wrong-key" },
    })
    expect(wrongXApiKey.status).toBe(401)
  })
})
