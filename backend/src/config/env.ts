import { z } from "zod";

const defaultOrigins = ["http://localhost:8080", "http://127.0.0.1:8080"];
const loopback = new Set(["127.0.0.1", "localhost", "::1"]);

function optionalValue(value: unknown) {
  return typeof value === "string" && !value.trim() ? undefined : value;
}

const configSchema = z.object({
  APP_ENV: z.enum(["development", "test", "staging", "production"]),
  HOST: z.string().trim().min(1).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  ALLOWED_ORIGINS: z.string().optional(),
  LOG_LEVEL: z.enum(["silent", "fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  DATABASE_URL: z.preprocess(optionalValue, z.string().optional()),
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(20).default(4),
  FREE_CHECKOUTS_ENABLED: z.enum(["true", "false"]).default("false"),
});

export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
  tlsEnabled: boolean;
  caPath?: string;
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

function parseDatabaseUrl(raw: string, connectionLimit: number): DatabaseConfig {
  const error = new ConfigurationError(
    "DATABASE_URL must use a mysql:// TCP connection with database and credentials. " +
    "Non-loopback connections require sslaccept=strict; sslcert is optional.",
  );
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const port = url.port ? Number(url.port) : 3306;
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const database = decodeURIComponent(url.pathname.slice(1));
    const caPath = url.searchParams.get("sslcert") || undefined;
    const strictTls = url.searchParams.get("sslaccept") === "strict";
    const loopbackHost = loopback.has(host.toLowerCase());
    const validTlsQuery =
      (url.searchParams.size === 0 && !caPath && !strictTls) ||
      (strictTls && url.searchParams.size === (caPath ? 2 : 1));
    if (
      url.protocol !== "mysql:" || url.hash || !host || !user || !password ||
      !/^[A-Za-z0-9_-]+$/.test(database) || port < 1 || port > 65535 ||
      !validTlsQuery ||
      (!loopbackHost && !strictTls)
    ) {
      throw error;
    }
    return { host, port, user, password, database, connectionLimit, tlsEnabled: strictTls, caPath };
  } catch {
    throw error;
  }
}

export function parseEnv(source: NodeJS.ProcessEnv) {
  const result = configSchema.safeParse({
    ...source,
    APP_ENV: source.APP_ENV ?? (source.NODE_ENV === "production" ? "production" : "development"),
  });
  if (!result.success) {
    const names = result.error.issues.map((issue) => issue.path.join("."));
    throw new ConfigurationError(`Invalid environment variables: ${names.join(", ")}`);
  }
  const env = result.data;
  const hosted = env.APP_ENV === "staging" || env.APP_ENV === "production";
  if (env.FREE_CHECKOUTS_ENABLED === "true" && hosted) {
    throw new ConfigurationError("FREE_CHECKOUTS_ENABLED is only allowed in local development or test environments.");
  }
  if (source.NODE_ENV === "production" && !hosted) {
    throw new ConfigurationError("NODE_ENV=production requires APP_ENV=staging or production.");
  }
  if (hosted && (!env.ALLOWED_ORIGINS || !env.DATABASE_URL)) {
    throw new ConfigurationError("Hosted environments require ALLOWED_ORIGINS and DATABASE_URL.");
  }

  const origins = env.ALLOWED_ORIGINS?.split(",").map((entry) => entry.trim()) ?? defaultOrigins;
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (url.origin !== origin || !["https:", "http:"].includes(url.protocol)) throw new Error();
      const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
      if (hosted && (url.protocol !== "https:" || loopback.has(host) || host.endsWith(".localhost") || /^127\./.test(host))) throw new Error();
    } catch {
      throw new ConfigurationError("ALLOWED_ORIGINS must contain exact HTTP origins and use HTTPS when hosted. Hosted origins cannot be loopback.");
    }
  }

  const database = env.DATABASE_URL ? parseDatabaseUrl(env.DATABASE_URL, env.DB_CONNECTION_LIMIT) : undefined;
  return {
    environment: env.APP_ENV,
    host: env.HOST ?? (hosted ? "0.0.0.0" : "127.0.0.1"),
    port: env.PORT ?? (hosted ? 3000 : 5000),
    allowedOrigins: new Set(origins),
    logLevel: env.LOG_LEVEL,
    secureCookies: hosted,
    freeCheckoutsEnabled: env.FREE_CHECKOUTS_ENABLED === "true" && !hosted && (!database || loopback.has(database.host)),
    database,
  };
}

export type AppConfig = ReturnType<typeof parseEnv>;
