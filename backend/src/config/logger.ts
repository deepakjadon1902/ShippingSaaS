import pino from "pino";
import type { AppConfig } from "./env.js";

export function createLogger(config: AppConfig) {
  return pino({
    level: config.logLevel,
    base: { service: "brajmart-shipping-api", environment: config.environment },
    redact: {
      paths: [
        "req.headers", "headers.authorization", "headers.cookie", "headers[\"set-cookie\"]",
        "password", "token", "secret", "databaseUrl", "*.password", "*.token", "*.secret",
      ],
      remove: true,
    },
  });
}
