import { z } from "zod";

const defaultOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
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
});

export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
  caPath?: string;
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

function parseDatabaseUrl(raw: string, connectionLimit: number, hosted: boolean): DatabaseConfig {
  const error = new ConfigurationError(
    "DATABASE_URL must use a mysql:// TCP connection with database and credentials. " +
    "Hosted non-loopback connections require sslcert and sslaccept=strict.",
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
    if (
      url.protocol !== "mysql:" || url.hash || !host || !user || !password ||
      !/^[A-Za-z0-9_-]+$/.test(database) || port < 1 || port > 65535 ||
      url.searchParams.size !== (caPath && strictTls ? 2 : 0) ||
      (hosted && !loopback.has(host.toLowerCase()) && !caPath)
    ) {
      throw error;
    }
    return { host, port, user, password, database, connectionLimit, caPath };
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
      if (hosted && url.protocol !== "https:") throw new Error();
    } catch {
      throw new ConfigurationError("ALLOWED_ORIGINS must contain exact HTTP origins and use HTTPS when hosted.");
    }
  }

  return {
    environment: env.APP_ENV,
    host: env.HOST ?? (hosted ? "0.0.0.0" : "127.0.0.1"),
    port: env.PORT ?? (hosted ? 3000 : 4000),
    allowedOrigins: new Set(origins),
    logLevel: env.LOG_LEVEL,
    secureCookies: hosted,
    database: env.DATABASE_URL ? parseDatabaseUrl(env.DATABASE_URL, env.DB_CONNECTION_LIMIT, hosted) : undefined,
  };
}

export type AppConfig = ReturnType<typeof parseEnv>;
