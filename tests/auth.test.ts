import { describe, expect, test } from "bun:test"

import {
  isAuthorized,
  unauthorizedResponse,
  verifyApiKey,
} from "../src/lib/auth"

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

describe("isAuthorized and unauthorizedResponse", () => {
  test("accepts valid Authorization Bearer token (case-insensitive scheme)", () => {
    expect(
      isAuthorized(
        "top-secret",
        new Headers({ Authorization: "Bearer top-secret" }),
      ),
    ).toBe(true)
    expect(
      isAuthorized(
        "top-secret",
        new Headers({ authorization: "bearer   top-secret  " }),
      ),
    ).toBe(true)
  })

  test("accepts valid x-api-key header for Anthropic SDK compatibility", () => {
    expect(
      isAuthorized("top-secret", new Headers({ "x-api-key": "top-secret" })),
    ).toBe(true)
  })

  test("rejects missing or invalid credentials and builds 401 JSON response", async () => {
    expect(isAuthorized("top-secret", new Headers())).toBe(false)
    expect(
      isAuthorized(
        "top-secret",
        new Headers({ Authorization: "Bearer wrong-key" }),
      ),
    ).toBe(false)
    expect(
      isAuthorized(
        "top-secret",
        new Headers({ Authorization: "Basic top-secret" }),
      ),
    ).toBe(false)
    expect(
      isAuthorized("top-secret", new Headers({ "x-api-key": "wrong-key" })),
    ).toBe(false)

    const res = unauthorizedResponse()
    expect(res.status).toBe(401)
    expect(res.headers.get("content-type")).toContain("application/json")
    expect(await res.json()).toEqual({
      error: {
        message: "Unauthorized",
        type: "authentication_error",
      },
    })
  })
})
