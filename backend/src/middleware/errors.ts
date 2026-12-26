import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string,
    public readonly options?: { fieldErrors?: Record<string, string[]>; retryAfter?: number }) {
    super(message);
  }
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, "NOT_FOUND", "This API route was not found."));
};

function databaseErrorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const requestId = res.getHeader("X-Request-ID");
    const type = typeof error === "object" && error && "type" in error ? error.type : undefined;
    let failure: ApiError;
    if (error instanceof ApiError) {
      failure = error;
    } else if (type === "entity.parse.failed") {
      failure = new ApiError(400, "MALFORMED_JSON", "The request body is not valid JSON.");
    } else if (type === "entity.too.large") {
      failure = new ApiError(413, "PAYLOAD_TOO_LARGE", "The request body exceeds the size limit.");
    } else if (type === "encoding.unsupported" || type === "charset.unsupported") {
      failure = new ApiError(415, "UNSUPPORTED_BODY", "The request body encoding is unsupported.");
    } else if (["P2021", "P2024", "P2028", "P2039", "ER_ACCESS_DENIED_ERROR"].includes(databaseErrorCode(error) ?? "")) {
      const schemaUnavailable = databaseErrorCode(error) === "P2021";
      failure = new ApiError(
        503,
        schemaUnavailable ? "SCHEMA_NOT_READY" : "DATABASE_UNAVAILABLE",
        schemaUnavailable ? "The required database schema is unavailable. Please try again shortly." : "The database is temporarily unavailable. Please try again.",
      );
    } else {
      failure = new ApiError(500, "INTERNAL_ERROR", "The server could not complete the request.");
    }

    if (failure.status >= 500) {
      logger.error({ requestId, status: failure.status, code: failure.code }, "API request failed");
    }
    if (failure.options?.retryAfter) res.setHeader("Retry-After", failure.options.retryAfter);
    res.status(failure.status).json({ error: {
      code: failure.code, message: failure.message, requestId, fieldErrors: failure.options?.fieldErrors,
    } });
  };
}
