import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Logger } from "pino";

export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    res.setHeader("X-Request-ID", requestId);
    res.once("close", () => {
      logger.info({
        requestId,
        method: req.method,
        status: res.statusCode,
        completed: res.writableFinished,
        durationMs: Math.round(performance.now() - startedAt),
      }, "HTTP request");
    });
    next();
  };
}
