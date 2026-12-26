import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { ConfigurationError, type AppConfig } from "./env.js";

const optional = <Value>(schema: z.ZodType<Value>) =>
  z.preprocess((value) => value === "" ? undefined : value, schema.optional());
const schema = z.object({
  AUTH_SECRET: optional(z.string().regex(/^[0-9a-f]{64}$/i)),
  AUTH_FRONTEND_ORIGIN: optional(z.string()),
  AUTH_SESSION_TTL_MINUTES: z.coerce.number().int().min(1).max(43200).default(10080),
  AUTH_SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(43200).default(60),
  AUTH_TRUSTED_PROXIES: optional(z.string()),
  GOOGLE_CLIENT_ID: optional(z.string().min(1)),
  GOOGLE_CLIENT_SECRET: optional(z.string().min(1)),
  GOOGLE_REDIRECT_URI: optional(z.string()),
  RESEND_API_KEY: optional(z.string().min(1)),
  AUTH_MAIL_FROM: optional(z.email()),
});

function validProxy(value: string) {
  const [address, prefix, ...extra] = value.split("/");
  const family = isIP(address ?? "");
  return family !== 0 && !extra.length && (prefix === undefined ||
    (/^[0-9]+$/.test(prefix) && Number(prefix) > 0 && Number(prefix) <= (family === 4 ? 32 : 128)));
}

const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

function validGoogleRedirect(value: string) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || (url.protocol === "http:" && localHosts.has(url.hostname))) &&
      !url.username && !url.password && !url.search && !url.hash &&
      url.pathname === "/api/v1/auth/google/callback"
    );
  } catch {
    return false;
  }
}

function chooseGoogleRedirect(values: string[], app: AppConfig) {
  const preferred = values.find((value) => {
    const url = new URL(value);
    const local = localHosts.has(url.hostname);
    return app.secureCookies ? url.protocol === "https:" && !local : url.protocol === "http:" && local;
  });
  if (preferred) return preferred;
  if (app.secureCookies) {
    throw new ConfigurationError("Hosted Google OAuth requires an HTTPS callback URL.");
  }
  return values[0];
}

export function parseAuthEnv(raw: NodeJS.ProcessEnv, app: AppConfig) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigurationError(`Invalid authentication variables: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  }
  const env = parsed.data;
  if (app.secureCookies && !env.AUTH_SECRET) {
    throw new ConfigurationError("Hosted authentication requires AUTH_SECRET.");
  }
  const frontendOrigin = env.AUTH_FRONTEND_ORIGIN ??
    (app.allowedOrigins.has("http://127.0.0.1:8080") ? "http://127.0.0.1:8080" : [...app.allowedOrigins][0]);
  if (!frontendOrigin || !app.allowedOrigins.has(frontendOrigin)) {
    throw new ConfigurationError("AUTH_FRONTEND_ORIGIN must be one of the approved origins.");
  }
  const trustedProxies = env.AUTH_TRUSTED_PROXIES?.split(",").map((value) => value.trim()) ?? [];
  if (trustedProxies.some((value) => !validProxy(value))) {
    throw new ConfigurationError("AUTH_TRUSTED_PROXIES must list trusted IP addresses or CIDR ranges.");
  }
  const googleValues = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI];
  if (googleValues.some(Boolean) && !googleValues.every(Boolean)) {
    throw new ConfigurationError("Google OAuth requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI.");
  }
  const googleRedirects = env.GOOGLE_REDIRECT_URI?.split(",").map((value) => value.trim()) ?? [];
  if (googleRedirects.length && googleRedirects.some((value) => !value || !validGoogleRedirect(value))) {
    throw new ConfigurationError(
      "GOOGLE_REDIRECT_URI must contain exact OAuth callback URLs separated by commas.",
    );
  }
  const googleRedirectUri = googleRedirects.length ? chooseGoogleRedirect(googleRedirects, app) : undefined;
  if (Boolean(env.RESEND_API_KEY) !== Boolean(env.AUTH_MAIL_FROM)) {
    throw new ConfigurationError("Email delivery requires RESEND_API_KEY and AUTH_MAIL_FROM.");
  }
  return {
    secret: env.AUTH_SECRET ? Buffer.from(env.AUTH_SECRET, "hex") : randomBytes(32),
    frontendOrigin,
    secureCookies: app.secureCookies,
    trustedProxies,
    sessionTtlMs: env.AUTH_SESSION_TTL_MINUTES * 60_000,
    idleTtlMs: Math.min(env.AUTH_SESSION_IDLE_MINUTES, env.AUTH_SESSION_TTL_MINUTES) * 60_000,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && googleRedirectUri
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: googleRedirectUri }
      : undefined,
    mail: env.RESEND_API_KEY && env.AUTH_MAIL_FROM ? { apiKey: env.RESEND_API_KEY, from: env.AUTH_MAIL_FROM } : undefined,
  };
}

export type AuthConfig = ReturnType<typeof parseAuthEnv>;
