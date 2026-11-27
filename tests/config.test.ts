import { describe, expect, test } from "bun:test"

import {
  copilotUpstreamHeaders,
  DEFAULT_COPILOT_CHAT_VERSION,
  DEFAULT_VSCODE_VERSION,
  GITHUB_API_VERSION,
  githubTokenExchangeHeaders,
  parseConfig,
} from "../src/lib/config"

describe("parseConfig", () => {
  const validEnv = {
    GH_TOKEN: "ghu_validToken123456",
    API_KEY: "secret-local-key",
  }

  test("parses minimal required env with expected defaults", () => {
    const config = parseConfig(validEnv)

    expect(config).toEqual({
      ghToken: "ghu_validToken123456",
      apiKey: "secret-local-key",
      port: 4141,
      vscodeVersion: DEFAULT_VSCODE_VERSION,
      copilotChatVersion: DEFAULT_COPILOT_CHAT_VERSION,
      logLevel: "info",
    })
  })

  test("accepts explicit optional env overrides", () => {
    const config = parseConfig({
      ...validEnv,
      PORT: "8080",
      VSCODE_VERSION: "1.150.0",
      COPILOT_CHAT_VERSION: "0.80.1",
      LOG_LEVEL: "debug",
    })

    expect(config.port).toBe(8080)
    expect(config.vscodeVersion).toBe("1.150.0")
    expect(config.copilotChatVersion).toBe("0.80.1")
    expect(config.logLevel).toBe("debug")
  })

  test("rejects missing or empty GH_TOKEN without leaking secrets", () => {
    expect(() => parseConfig({ API_KEY: "secret" })).toThrow(/GH_TOKEN/)
    expect(() => parseConfig({ GH_TOKEN: "   ", API_KEY: "secret" })).toThrow(
      /GH_TOKEN/,
    )
  })

  test("rejects non-ghu token prefixes", () => {
    const badToken = "gho_shouldNotBeAcceptedSecret"
    try {
      parseConfig({ GH_TOKEN: badToken, API_KEY: "secret" })
      expect.unreachable("Expected parseConfig to throw for gho_ prefix")
    } catch (error) {
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/ghu_/)
      expect((error as Error).message).not.toContain(badToken)
    }

    expect(() =>
      parseConfig({ GH_TOKEN: "github_pat_12345", API_KEY: "secret" }),
    ).toThrow(/ghu_/)
  })

  test("rejects missing or empty API_KEY (fail-closed)", () => {
    expect(() => parseConfig({ GH_TOKEN: "ghu_abc" })).toThrow(/API_KEY/)
    expect(() => parseConfig({ GH_TOKEN: "ghu_abc", API_KEY: "  " })).toThrow(
      /API_KEY/,
    )
  })

  test("rejects out-of-range or non-integer PORT values", () => {
    expect(() => parseConfig({ ...validEnv, PORT: "0" })).toThrow(/PORT/)
    expect(() => parseConfig({ ...validEnv, PORT: "65536" })).toThrow(/PORT/)
    expect(() => parseConfig({ ...validEnv, PORT: "abc" })).toThrow(/PORT/)
    expect(() => parseConfig({ ...validEnv, PORT: "4141.5" })).toThrow(/PORT/)
  })

  test("rejects unsupported LOG_LEVEL values", () => {
    expect(() => parseConfig({ ...validEnv, LOG_LEVEL: "trace" })).toThrow(
      /LOG_LEVEL/,
    )
  })
})

describe("header builders", () => {
  test("builds GitHub token exchange headers with ghu token and dated API version", () => {
    const headers = githubTokenExchangeHeaders({
      ghToken: "ghu_xyz",
      vscodeVersion: "1.144.0",
      copilotChatVersion: "0.72.0",
    })

    expect(headers["authorization"]).toBe("token ghu_xyz")
    expect(headers["editor-version"]).toBe("vscode/1.144.0")
    expect(headers["editor-plugin-version"]).toBe("copilot-chat/0.72.0")
    expect(headers["user-agent"]).toBe("GitHubCopilotChat/0.72.0")
    expect(headers["x-github-api-version"]).toBe(GITHUB_API_VERSION)
  })

  test("builds upstream Copilot headers preserving allowed caller headers and stripping client auth", () => {
    const incoming = new Headers({
      authorization: "Bearer local-proxy-secret",
      "x-api-key": "local-proxy-secret",
      "content-type": "application/json",
      accept: "text/event-stream",
      "x-request-id": "req-custom-123",
      "x-initiator": "user",
      "copilot-vision-request": "true",
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14",
    })

    const upstream = copilotUpstreamHeaders({
      copilotToken: "tid=exchanged-copilot-jwt",
      config: {
        vscodeVersion: "1.144.0",
        copilotChatVersion: "0.72.0",
      },
      incomingHeaders: incoming,
    })

    expect(upstream.get("authorization")).toBe("Bearer tid=exchanged-copilot-jwt")
    expect(upstream.get("x-api-key")).toBeNull()
    expect(upstream.get("editor-version")).toBe("vscode/1.144.0")
    expect(upstream.get("editor-plugin-version")).toBe("copilot-chat/0.72.0")
    expect(upstream.get("copilot-integration-id")).toBe("vscode-chat")
    expect(upstream.get("user-agent")).toBe("GitHubCopilotChat/0.72.0")
    expect(upstream.get("openai-intent")).toBe("conversation-edits")
    expect(upstream.get("x-github-api-version")).toBe("2026-08-01")
    expect(upstream.get("x-request-id")).toBe("req-custom-123")
    expect(upstream.get("x-initiator")).toBe("user")
    expect(upstream.get("copilot-vision-request")).toBe("true")
    expect(upstream.get("anthropic-version")).toBe("2023-06-01")
    expect(upstream.get("anthropic-beta")).toBe(
      "interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14",
    )
    expect(upstream.get("content-type")).toBe("application/json")
    expect(upstream.get("accept")).toBe("text/event-stream")
  })

  test("defaults x-initiator to agent and generates x-request-id when omitted by caller", () => {
    const upstream = copilotUpstreamHeaders({
      copilotToken: "tid=jwt",
      config: {
        vscodeVersion: "1.144.0",
        copilotChatVersion: "0.72.0",
      },
      incomingHeaders: new Headers(),
    })

    expect(upstream.get("x-initiator")).toBe("agent")
    expect(upstream.get("x-request-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
    expect(upstream.get("copilot-vision-request")).toBeNull()
  })
})
