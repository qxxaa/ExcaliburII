import { Hono } from "hono"

import {
  forwardToCopilot,
  type PassthroughDependencies,
} from "../lib/passthrough"

export const createEmbeddingsRoute = (deps: PassthroughDependencies): Hono => {
  const route = new Hono()
  route.post("/", (c) => forwardToCopilot(c, "/embeddings", deps))
  return route
}
