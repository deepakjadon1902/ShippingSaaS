import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Logger } from "pino";
import type { AppConfig } from "../../config/env.js";
import { ConfigurationError } from "../../config/env.js";
import type { CourierCredential, Prisma } from "../../generated/prisma/client.js";
import type { CourierCapabilityKind, CourierEnvironment } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { missing } from "../tenancy/permissions.js";
import { secrets, type ProviderAdapter, type ProviderRegistry, type Secrets } from "./providers.js";

type Binding = Pick<CourierCredential, "id" | "tenantId" | "providerId" | "environment">;
const aad = (scope: Binding) => Buffer.from(JSON.stringify([scope.id, scope.tenantId, scope.providerId, scope.environment]));
export const badCredential = () => new ApiError(503, "COURIER_CREDENTIAL_UNAVAILABLE", "This courier's credential is unavailable.");
export const unavailableProvider = () => new ApiError(422, "COURIER_UNAVAILABLE", "This courier is unavailable for the active business.");
export const unsupported = () => new ApiError(422, "COURIER_CAPABILITY_UNAVAILABLE", "This courier operation is unavailable.");

export class CredentialVault {
  private readonly keys = new Map<string, Buffer>();
  constructor(readonly currentId: string, current: Buffer, previous?: { id: string; key: Buffer }) {
    this.keys.set(currentId, current);
    if (previous) this.keys.set(previous.id, previous.key);
  }
  seal(binding: Binding, value: Secrets) {
    const key = this.keys.get(this.currentId);
    if (!key) throw badCredential();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(aad(binding));
    const content = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return ["v1", this.currentId, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), content.toString("base64url")].join(".");
  }
  open(record: Pick<CourierCredential, keyof Binding | "ciphertext" | "keyId">) {
    try {
      const [version, id, iv, tag, data, extra] = record.ciphertext.split(".");
      const key = id ? this.keys.get(id) : undefined;
      if (version !== "v1" || id !== record.keyId || !key || !iv || !tag || !data || extra !== undefined) throw badCredential();
      const nonce = Buffer.from(iv, "base64url");
      const auth = Buffer.from(tag, "base64url");
      if (nonce.length !== 12 || auth.length !== 16) throw badCredential();
      const decipher = createDecipheriv("aes-256-gcm", key, nonce);
      decipher.setAAD(aad(record));
      decipher.setAuthTag(auth);
      return secrets.parse(JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8")));
    } catch { throw badCredential(); }
  }
}

export function courierVault(env: NodeJS.ProcessEnv) {
  const [id, key, previousId, previous] = [env.COURIER_ENCRYPTION_KEY_ID, env.COURIER_ENCRYPTION_KEY, env.COURIER_PREVIOUS_KEY_ID, env.COURIER_PREVIOUS_KEY];
  if (![id, key, previousId, previous].some(Boolean)) return undefined;
  const validId = (value?: string) => !!value && /^[A-Za-z0-9_-]{1,32}$/.test(value);
  const validKey = (value?: string) => !!value && /^[0-9a-f]{64}$/i.test(value);
  if (!validId(id) || !validKey(key) || (previousId || previous) && (!validId(previousId) || !validKey(previous) || previousId === id)) {
    throw new ConfigurationError("Invalid courier credential encryption configuration.");
  }
  return new CredentialVault(id!, Buffer.from(key!, "hex"), previousId && previous ? { id: previousId, key: Buffer.from(previous, "hex") } : undefined);
}

export type CourierRuntime = {
  registry: ProviderRegistry; environment: CourierEnvironment; vault?: CredentialVault; timeoutMs: number; logger?: Pick<Logger, "info">;
  /** Backend-only credentials for providers that expose a normalized public/aggregator tracking API. */
  platformSecrets?: ReadonlyMap<string, Secrets>;
};
export function courierRuntime(registry: ProviderRegistry, env: AppConfig["environment"], source: NodeJS.ProcessEnv = {}, logger?: CourierRuntime["logger"],
  platformSecrets: ReadonlyMap<string, Secrets> = new Map()): CourierRuntime {
  return { registry, environment: env === "production" ? "LIVE" : "SANDBOX", vault: courierVault(source), timeoutMs: 7000, logger, platformSecrets };
}
export const credentialSlot = (tenant: string, provider: string, env: CourierEnvironment) => `${tenant}:${provider}:${env}`;

export async function assignedProvider(db: Prisma.TransactionClient, tenantId: string, providerId: string) {
  const assignment = await db.tenantCourierAssignment.findUnique({ where: { tenantId_providerId: { tenantId, providerId } },
    include: { provider: { include: { capabilities: { take: 8 } } } } });
  if (!assignment) throw missing();
  if (!assignment.active || !assignment.provider.enabled) throw unavailableProvider();
  return assignment.provider;
}

export function unlock(runtime: CourierRuntime, adapter: ProviderAdapter, credential: CourierCredential) {
  if (!runtime.vault || credential.environment !== runtime.environment || !credential.activeSlot) throw badCredential();
  const value = runtime.vault.open(credential);
  try { if (adapter.validateCredentials(value)) return value; } catch { /* A provider's validation error must remain redacted. */ }
  throw badCredential();
}

type CapabilityProof = { kind: CourierCapabilityKind; enabled: boolean; reference: string; verifiedAt: Date };

export function verifyCapability(runtime: CourierRuntime, code: string, rows: readonly CapabilityProof[], kind: CourierCapabilityKind) {
  const adapter = runtime.registry.get(code, runtime.environment);
  if (adapter && runtime.registry.allows(adapter, kind) && rows.some((row) =>
    row.kind === kind && row.enabled && row.reference.trim() && row.verifiedAt <= new Date())) return adapter;
}

export async function capability(db: Prisma.TransactionClient, runtime: CourierRuntime, tenantId: string, providerId: string, kind: CourierCapabilityKind) {
  const provider = await assignedProvider(db, tenantId, providerId);
  const adapter = verifyCapability(runtime, provider.code, provider.capabilities, kind);
  if (!adapter) throw unsupported();
  const credential = await db.courierCredential.findUnique({ where: { activeSlot: credentialSlot(tenantId, providerId, runtime.environment) } });
  if (!credential || credential.tenantId !== tenantId || credential.providerId !== providerId) throw badCredential();
  return { provider, adapter, credential, secrets: unlock(runtime, adapter, credential) };
}
