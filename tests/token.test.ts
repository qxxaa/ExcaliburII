import { describe, expect, test } from "bun:test"

import { createLogger } from "../src/lib/logger"
import { resolveCopilotApiUrl, TokenManager } from "../src/lib/token"

describe("resolveCopilotApiUrl", () => {
  test("prefers authoritative endpoints.api across individual, business, and enterprise", () => {
    expect(
      resolveCopilotApiUrl({
        token: "tid=1;proxy-ep=proxy.individual.githubcopilot.com",
        endpoints: { api: "https://api.enterprise.githubcopilot.com/" },
      }),
    ).toBe("https://api.enterprise.githubcopilot.com")

    expect(
      resolveCopilotApiUrl({
        token: "tid=1",
        endpoints: { api: "https://api.business.githubcopilot.com" },
      }),
    ).toBe("https://api.business.githubcopilot.com")

    expect(
      resolveCopilotApiUrl({
        token: "tid=1",
        endpoints: { api: "https://api.individual.githubcopilot.com" },
      }),
    ).toBe("https://api.individual.githubcopilot.com")
  })

  test("falls back to proxy-ep inside the issued token when endpoints.api is absent", () => {
    expect(
      resolveCopilotApiUrl({
        token: "tid=abc;exp=9999999999;sku=copilot;proxy-ep=proxy.enterprise.githubcopilot.com;st=dotcom",
      }),
    ).toBe("https://api.enterprise.githubcopilot.com")

    expect(
      resolveCopilotApiUrl({
        token: "tid=abc;proxy-ep=https://proxy.individual.githubcopilot.com/",
      }),
    ).toBe("https://api.individual.githubcopilot.com")
  })

  test("falls back to https://api.githubcopilot.com when neither endpoints.api nor proxy-ep exists", () => {
    expect(resolveCopilotApiUrl({ token: "tid=plain-token" })).toBe(
      "https://api.githubcopilot.com",
    )
  })
})

describe("TokenManager", () => {
  const silentLogger = createLogger("silent")

  test("exchanges ghu_ token at startup and stores token + auto-detected endpoint", async () => {
    let seenUrl = ""
    let seenAuth = ""
    const nowMs = 1_700_000_000_000

    const manager = new TokenManager({
      config: {
        ghToken: "ghu_testToken",
        vscodeVersion: "1.144.0",
        copilotChatVersion: "0.72.0",
      },
      logger: silentLogger,
      now: () => nowMs,
      fetchImpl: (async (input, init) => {
        seenUrl = String(input)
        const h = new Headers(init?.headers)
        seenAuth = h.get("authorization") ?? ""
        return Response.json({
          token: "tid=issued-1",
          expires_at: 1_700_001_800,
          endpoints: { api: "https://api.individual.githubcopilot.com/" },
        })
      }),
    })

    await manager.initialize()
    manager.stop()

    expect(seenUrl).toBe("https://api.github.com/copilot_internal/v2/token")
    expect(seenAuth).toBe("token ghu_testToken")
    expect(manager.getCredentials()).toEqual({
      copilotToken: "tid=issued-1",
      copilotApiUrl: "https://api.individual.githubcopilot.com",
    })
  })

  test("fails startup cleanly when GitHub rejects the ghu_ token", async () => {
    const manager = new TokenManager({
      config: {
        ghToken: "ghu_revoked",
        vscodeVersion: "1.144.0",
        copilotChatVersion: "0.72.0",
      },
      logger: silentLogger,
      fetchImpl: (async () =>
        new Response('{"message":"Bad credentials"}', {
          status: 401,
        })),
    })

    await expect(manager.initialize()).rejects.toThrow(/401/)
    manager.stop()
  })

  test("proactively refreshes before expiry and survives transient refresh failures without throwing", async () => {
    let callCount = 0
    let currentNowMs = 1_700_000_000_000
    const scheduledDelays: number[] = []
    let pendingCallback: (() => void) | undefined

    const manager = new TokenManager({
      config: {
        ghToken: "ghu_testToken",
        vscodeVersion: "1.144.0",
        copilotChatVersion: "0.72.0",
      },
      logger: silentLogger,
      now: () => currentNowMs,
      scheduleTimer: ((fn: () => void, delayMs: number) => {
        scheduledDelays.push(delayMs)
        pendingCallback = fn
        return 1 as unknown as ReturnType<typeof setTimeout>
      }),
      clearTimer: () => {
        pendingCallback = undefined
      },
      fetchImpl: (async () => {
        callCount += 1
        if (callCount === 1) {
          return Response.json({
            token: "tid=first",
            expires_at: 1_700_000_600, // +600s -> refresh in 480s (600 - 120)
            endpoints: { api: "https://api.individual.githubcopilot.com" },
          })
        }
        if (callCount === 2) {
          // Simulate transient Squid/GitHub failure on background refresh
          return new Response("Bad Gateway", { status: 502 })
        }
        return Response.json({
          token: "tid=recovered",
          expires_at: 1_700_001_800,
          endpoints: { api: "https://api.enterprise.githubcopilot.com" },
        })
      }),
    })

    await manager.initialize()
    expect(scheduledDelays[0]).toBe(480_000)

    // Trigger first background refresh -> hits 502, must NOT throw, keeps old token, schedules backoff
    currentNowMs += 480_000
    pendingCallback?.()
    await Bun.sleep(10)
    expect(manager.getCredentials().copilotToken).toBe("tid=first")
    expect(scheduledDelays.length).toBe(2)
    expect(scheduledDelays[1]).toBeGreaterThanOrEqual(5_000)

    // Trigger retry -> recovers with new token and updated endpoint
    pendingCallback?.()
    await Bun.sleep(10)
    expect(manager.getCredentials()).toEqual({
      copilotToken: "tid=recovered",
      copilotApiUrl: "https://api.enterprise.githubcopilot.com",
    })

    manager.stop()
  })

  test("notifyUpstreamAuthFailure enforces cooldown and deduplicates concurrent refreshes", async () => {
    let exchangeCalls = 0
    let currentNowMs = 1_700_000_000_000

    const manager = new TokenManager({
      config: {
        ghToken: "ghu_testToken",
        vscodeVersion: "1.144.0",
        copilotChatVersion: "0.72.0",
      },
      logger: silentLogger,
      now: () => currentNowMs,
      fetchImpl: (async () => {
        exchangeCalls += 1
        await Bun.sleep(15)
        return Response.json({
          token: `tid=tok-${exchangeCalls}`,
          expires_at: Math.floor(currentNowMs / 1000) + 1800,
          endpoints: { api: "https://api.individual.githubcopilot.com" },
        })
      }),
    })

    await manager.initialize()
    expect(exchangeCalls).toBe(1)

    // Within 30s cooldown of initial exchange (e.g. #42 connection-bound 401): ignored
    currentNowMs += 5_000
    await manager.notifyUpstreamAuthFailure()
    expect(exchangeCalls).toBe(1)

    // Past 30s cooldown: concurrent calls coalesce into a single exchange
    currentNowMs += 30_000
    await Promise.all([
      manager.notifyUpstreamAuthFailure(),
      manager.notifyUpstreamAuthFailure(),
      manager.notifyUpstreamAuthFailure(),
    ])
    expect(exchangeCalls).toBe(2)
    expect(manager.getCredentials().copilotToken).toBe("tid=tok-2")

    manager.stop()
  })
})
