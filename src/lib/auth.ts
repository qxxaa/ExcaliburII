import { createHash, timingSafeEqual } from "node:crypto"
import type { MiddlewareHandler } from "hono"

const sha256 = (value: string): Buffer =>
  createHash("sha256").update(value, "utf8").digest()

export const verifyApiKey = (
  expectedKey: string,
  candidate: string | undefined | null,
): boolean => {
  if (!expectedKey || !candidate) {
    return false
  }
  return timingSafeEqual(sha256(expectedKey), sha256(candidate))
}

const extractCandidateKey = (headers: Headers): string | undefined => {
  const authHeader = headers.get("authorization")
  if (authHeader) {
    const match = /^bearer\s+(.+)$/iu.exec(authHeader.trim())
    if (match?.[1]) {
      return match[1].trim()
    }
  }

  const xApiKey = headers.get("x-api-key")?.trim()
  if (xApiKey) {
    return xApiKey
  }

  return undefined
}

export const createAuthMiddleware = (
  getApiKey: () => string,
): MiddlewareHandler => {
  return async (c, next) => {
    const candidate = extractCandidateKey(c.req.raw.headers)
    if (!verifyApiKey(getApiKey(), candidate)) {
      return c.json(
        {
          error: {
            message: "Unauthorized",
            type: "authentication_error",
          },
        },
        401,
      )
    }
    await next()
  }
}
