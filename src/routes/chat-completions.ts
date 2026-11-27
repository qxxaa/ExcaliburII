import { Hono } from "hono"

import {
  forwardToCopilot,
  type PassthroughDependencies,
} from "../lib/passthrough"

export const createChatCompletionsRoute = (
  deps: PassthroughDependencies,
): Hono => {
  const route = new Hono()
  route.post("/", (c) => forwardToCopilot(c, "/chat/completions", deps))
  return route
}
