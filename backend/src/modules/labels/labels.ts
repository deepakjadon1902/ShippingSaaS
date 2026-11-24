import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { BillingJob, Prisma, PrismaClient, ShippingLabel } from "../../generated/prisma/client.js";
import type { LabelType } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { finishJob, maxJobAttempts } from "../billing/jobs.js";
import { capability, type CourierRuntime } from "../shipments/credentials.js";
import { pin, ProviderFault, snapshotSchema } from "../shipments/providers.js";
import { id } from "../tenancy/http.js";
import { auditTenant, lockTenant, tenantMembership, type TenantActor } from "../tenancy/scope.js";
import { merchantPdf, validateLabelPdf } from "./pdf.js";
import { getOfficialLabel } from "./provider.js";
import { type LabelVault, labelMediaType } from "./storage.js";

export const maxBatch = 20;
const day = 86_400_000;
const merchantOptions = z.strictObject({
  format: z.enum(["A4", "THERMAL_4X6", "THERMAL_100X150"]),
  accent: z.enum(["SLATE", "TEAL"]).default("SLATE"),
  includePhone: z.boolean().default(false),
  includeContact: z.boolean().default(false),
  includeProducts: z.boolean().default(true),
});
const shipIds = z.array(id).min(1).max(maxBatch).refine((ids) => new Set(ids).size === ids.length, "Select each shipment once.");
export const labelInput = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("MERCHANT_BRANDED"), shipmentIds: shipIds, options: merchantOptions }),
  z.strictObject({ type: z.literal("OFFICIAL_COURIER"), shipmentIds: shipIds }),
]);
type LabelInput = z.infer<typeof labelInput>;
export type LabelRuntime = { courier: CourierRuntime; vault?: LabelVault };
export const labelJobKey = (id: string) => `label-generate:${id}`;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const frozenShipment = snapshotSchema.omit({ items: true });
const officialKind = "OFFICIAL_COURIER";
const pendingStates = ["PENDING", "PROCESSING"];

const messages: Record<string, string> = {
  LABEL_STORAGE_UNAVAILABLE: "Private label storage is unavailable.",
  LABEL_STORAGE_FAILURE: "The label file could not be stored.",
  LABEL_PROVIDER_UNVERIFIED: "Official labels are unverified for the shipment's courier account.",
  LABEL_SHIPMENT_INELIGIBLE: "This shipment is unavailable for label generation.",
  LABEL_ACCESS_CHANGED: "The business or label-generation permissions changed.",
  LABEL_ADDRESS_INVALID: "The confirmed shipment is missing required printable shipment details.",
  PROVIDER_UNCERTAIN: "The courier outcome requires review before this label can be requested again.",
  LABEL_RETRY_UNAVAILABLE: "This label cannot be retried safely.",
};
const problem = (code: string) => new ApiError(422, code, messages[code] ?? "The label could not be generated.");

export const confirmedShipment = {
  id: true, tenantId: true, providerId: true, environment: true, state: true, awb: true, providerRef: true,
  provider: { select: { code: true, name: true, enabled: true, capabilities: {
    where: { kind: "LABEL_RETRIEVAL" }, select: { reference: true, verifiedAt: true, enabled: true },
  } } },
  order: { select: { merchantNumber: true } },
  operations: { where: { kind: "BOOKING", state: "CONFIRMED" }, orderBy: { createdAt: "asc" }, take: 1,
    select: { credentialId: true, providerRef: true, credential: { select: { activeSlot: true, environment: true,
      assignment: { select: { active: true } } } } } },
} satisfies Prisma.ShipmentSelect;
type ConfirmedShipment = Prisma.ShipmentGetPayload<{ select: typeof confirmedShipment }>;
const booking = (row: ConfirmedShipment) => row.state === "BOOKED" && /^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/.test(row.awb) &&
  row.providerRef.trim() && row.operations[0]?.providerRef === row.providerRef;

export function providerLabelCapability(runtime: LabelRuntime, row: ConfirmedShipment["provider"]) {
  const adapter = runtime.courier.registry.get(row.code, runtime.courier.environment);
  const verified = row.code !== "trackcourier" && adapter?.label && (adapter.labelMode === "READ_ONLY" || adapter.labelMode === "MAY_CREATE") &&
    row.capabilities.some((proof) => proof.enabled && proof.reference.trim() && proof.verifiedAt <= new Date());
  if (!verified) return "UNVERIFIED" as const;
  return row.enabled && runtime.courier.vault && runtime.vault ? "VERIFIED" as const : "UNAVAILABLE" as const;
}

export function availableForLabel(runtime: LabelRuntime, row: ConfirmedShipment, type: LabelType) {
  if (!booking(row)) return "LABEL_SHIPMENT_INELIGIBLE";
  if (!runtime.vault) return "LABEL_STORAGE_UNAVAILABLE";
  if (type !== officialKind) return null;
  const credential = row.operations[0]?.credential;
  return providerLabelCapability(runtime, row.provider) === "VERIFIED" && row.environment === runtime.courier.environment &&
    credential?.activeSlot && credential.environment === row.environment && credential.assignment.active ? null : "LABEL_PROVIDER_UNVERIFIED";
}

function recordJobEvent(tx: Prisma.TransactionClient, label: ShippingLabel, requestId: string, action: string, errorCode?: string, causeCode?: string) {
  return tx.tenantAuditEvent.create({ data: { tenantId: label.tenantId, actorId: label.createdById, requestId, action,
    detail: { labelId: label.id, type: label.type, ...(errorCode && { errorCode }), ...(causeCode && { causeCode }) },
  } });
}

async function expire(tx: Prisma.TransactionClient, label: ShippingLabel) {
  await tx.shippingLabelAsset.deleteMany({ where: { tenantId: label.tenantId, labelId: label.id } });
  await tx.shippingLabel.update({ where: { id: label.id }, data: { state: "EXPIRED", ...(label.dispatchMode !== "MAY_CREATE" && { activeKey: null }) } });
  await recordJobEvent(tx, label, randomUUID(), "SHIPPING_LABEL_EXPIRED");
}

export async function createLabelBatch(tx: Prisma.TransactionClient, runtime: LabelRuntime, user: TenantActor, tenantId: string,
  requestKey: string, input: LabelInput) {
  const options = input.type === "MERCHANT_BRANDED" ? input.options : {};
  const format = input.type === "MERCHANT_BRANDED" ? input.options.format : "PROVIDER_PDF";
  const digest = hash([user.userId, input.type, input.shipmentIds, options]);
  const existing = await tx.labelBatch.findUnique({ where: { tenantId_requestKey: { tenantId, requestKey } } });
  if (existing) {
    if (existing.digest !== digest) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This request key already belongs to another label request.");
    return existing.id;
  }
  const batch = await tx.labelBatch.create({ data: { tenantId, actorId: user.userId, requestKey, digest, type: input.type, format } });
  const keys = input.shipmentIds.map((shipmentId) => hash([shipmentId, input.type, format, options]));
  const shipments = await tx.shipment.findMany({ where: { tenantId, id: { in: input.shipmentIds } }, select: confirmedShipment });
  const byId = new Map(shipments.map((row) => [row.id, row]));
  const current = await tx.shippingLabel.findMany({ where: { tenantId, activeKey: { in: keys } } });
  const byKey = new Map(current.map((row) => [row.activeKey, row]));
  const entries: Prisma.LabelBatchItemCreateManyInput[] = [];
  const labels: Prisma.ShippingLabelCreateManyInput[] = [];
  const jobs: Prisma.BillingJobCreateManyInput[] = [];
  const audits: Prisma.TenantAuditEventCreateManyInput[] = [];
  const now = new Date();
  for (const [index, shipmentId] of input.shipmentIds.entries()) {
    const position = index + 1;
    const row = byId.get(shipmentId);
    if (!row) {
      entries.push({ tenantId, batchId: batch.id, position, rejection: "LABEL_SHIPMENT_INELIGIBLE" });
      continue;
    }
    const activeKey = keys[index]!;
    let label = byKey.get(activeKey);
    if (label?.state === "READY" && label.expiresAt && label.expiresAt <= now) {
      await expire(tx, label);
      if (label.dispatchMode !== "MAY_CREATE") label = undefined;
    }
    const labelId = label?.id ?? randomUUID();
    if (!label) {
      const errorCode = availableForLabel(runtime, row, input.type);
      labels.push({ id: labelId, tenantId, shipmentId, providerId: row.providerId,
        createdById: user.userId, type: input.type, format, options, activeKey: errorCode ? null : activeKey,
        state: errorCode ? "UNAVAILABLE" : "PENDING", errorCode, filename: `${input.type === officialKind ? "courier" : "merchant"}-label-${labelId}.pdf`,
      });
      if (!errorCode) jobs.push({ kind: "LABEL_GENERATE", subjectId: labelId, dedupeKey: labelJobKey(labelId), runAt: now });
      audits.push({ tenantId, actorId: user.userId, requestId: user.requestId,
        action: errorCode ? "SHIPPING_LABEL_UNAVAILABLE" : "SHIPPING_LABEL_QUEUED", detail: { labelId, type: input.type, ...(errorCode && { errorCode }) } });
    }
    entries.push({ tenantId, batchId: batch.id, position, labelId });
  }
  if (labels.length) await tx.shippingLabel.createMany({ data: labels });
  if (jobs.length) await tx.billingJob.createMany({ data: jobs });
  if (audits.length) await tx.tenantAuditEvent.createMany({ data: audits });
  await tx.labelBatchItem.createMany({ data: entries });
  await auditTenant(tx, user, tenantId, "SHIPPING_LABEL_BATCH_REQUESTED", { batchId: batch.id, type: input.type, count: input.shipmentIds.length });
  return batch.id;
}

async function eligible(tx: Prisma.TransactionClient, runtime: LabelRuntime, label: ShippingLabel) {
  const member = await tenantMembership(tx, label.createdById, label.tenantId).catch((error: unknown) => {
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) throw problem("LABEL_ACCESS_CHANGED");
    throw error;
  });
  if (!member.permissions.includes("labels.create")) throw problem("LABEL_ACCESS_CHANGED");
  const row = await tx.shipment.findUniqueOrThrow({ where: { tenantId_id: { tenantId: label.tenantId, id: label.shipmentId } }, select: confirmedShipment });
  const code = availableForLabel(runtime, row, label.type);
  if (code) throw problem(code);
  return { row, merchant: member.tenant };
}

async function officialAccess(tx: Prisma.TransactionClient, runtime: LabelRuntime, label: ShippingLabel, row: ConfirmedShipment) {
  const access = await capability(tx, runtime.courier, label.tenantId, row.providerId, "LABEL_RETRIEVAL").catch((error: unknown) => {
    if (error instanceof ApiError) throw problem("LABEL_PROVIDER_UNVERIFIED");
    throw error;
  });
  if (access.credential.id !== row.operations[0]?.credentialId) throw problem("LABEL_PROVIDER_UNVERIFIED");
  return access;
}

async function begin(db: PrismaClient, runtime: LabelRuntime, label: ShippingLabel, job: BillingJob) {
  return db.$transaction(async (tx) => {
    await lockTenant(tx, label.tenantId);
    await tx.$queryRaw`SELECT id FROM billing_jobs WHERE id = ${job.id} FOR UPDATE`;
    if (!await tx.billingJob.findFirst({ where: { id: job.id, state: "RUNNING", claimToken: job.claimToken,
      leaseUntil: { gt: new Date(Date.now() + runtime.courier.timeoutMs) } }, select: { id: true } })) return;
    const current = await tx.shippingLabel.findUniqueOrThrow({ where: { tenantId_id: { tenantId: label.tenantId, id: label.id } } });
    if (!pendingStates.includes(current.state)) return;
    const { row, merchant } = await eligible(tx, runtime, current);
    const access = current.type === officialKind ? await officialAccess(tx, runtime, current, row) : undefined;
    if (access && current.dispatchedAt &&
      (access.adapter.labelMode !== current.dispatchMode || access.adapter.version !== current.dispatchVersion)) {
      throw problem(current.dispatchMode === "MAY_CREATE" ? "PROVIDER_UNCERTAIN" : "LABEL_PROVIDER_UNVERIFIED");
    }
    const operation = current.dispatchMode === "MAY_CREATE" ? "LOOKUP" as const : "GENERATE" as const;
    if (access && operation === "LOOKUP" && (!access.adapter.findLabel || access.adapter.version !== current.dispatchVersion)) {
      throw problem("PROVIDER_UNCERTAIN");
    }
    await tx.shippingLabel.update({ where: { id: current.id }, data: { state: "PROCESSING", errorCode: null,
      ...(access && !current.dispatchedAt && { dispatchedAt: new Date(), dispatchMode: access.adapter.labelMode!, dispatchVersion: access.adapter.version }),
    } });
    await recordJobEvent(tx, current, job.id, operation === "LOOKUP" ? "SHIPPING_LABEL_LOOKUP_STARTED" : "SHIPPING_LABEL_GENERATION_STARTED");
    return { row, merchant, access, operation };
  }, { isolationLevel: "ReadCommitted" });
}

async function buildMerchant(db: PrismaClient, label: ShippingLabel, row: ConfirmedShipment,
  merchant: Awaited<ReturnType<typeof eligible>>["merchant"]) {
  const shipment = await db.shipment.findUniqueOrThrow({ where: { tenantId_id: { tenantId: label.tenantId, id: row.id } },
    select: { snapshot: true, weightKg: true, items: { select: { productName: true, quantity: true }, take: 50, orderBy: { line: "asc" } } } });
  const material = frozenShipment.safeParse(shipment.snapshot);
  if (!material.success) throw problem("LABEL_ADDRESS_INVALID");
  const data = material.data;
  const options = merchantOptions.parse(label.options);
  const { destinationPin, paymentMode, codAmount, currency } = data.assumptions;
  if (![data.recipientName, data.address1, data.city, data.region, data.merchantNumber].every((value) => value.trim()) ||
    !pin.safeParse(destinationPin).success || !shipment.weightKg.gt(0) || (paymentMode === "COD" && !codAmount)) {
    throw problem("LABEL_ADDRESS_INVALID");
  }
  const address = [data.address1, data.address2, data.landmark, `${data.city}, ${data.region} ${destinationPin}`]
    .filter((value): value is string => !!value?.trim());
  const bytes = await merchantPdf(options.format, { merchant: merchant.name, recipient: data.recipientName,
    contact: options.includeContact ? merchant.contactPhone ?? merchant.contactEmail : null,
    address, phone: options.includePhone ? data.recipientPhone : undefined, shipmentId: row.id, order: data.merchantNumber, awb: row.awb,
    weight: shipment.weightKg.toString(), payment: paymentMode === "COD" ? `COD ${currency} ${codAmount}` : "Prepaid",
    items: options.includeProducts ? shipment.items : undefined,
  }, options.accent);
  return { bytes, format: options.format, originalFilename: label.filename };
}

const knownErrors = new Set([...Object.keys(messages), "LABEL_SIZE", "LABEL_CONTENT_TOO_LONG", "LABEL_UNSUPPORTED_TEXT",
  "LABEL_PDF_INVALID", "INVALID_PROVIDER_PDF", "UNSAFE_PROVIDER_URL", "PROVIDER_TEMPORARY", "PROVIDER_LABEL_EXPIRED"]);
const temporary = ["PROVIDER_TEMPORARY", "LABEL_STORAGE_FAILURE"];
const retryable = [...temporary, "LABEL_LEASE_EXHAUSTED", "LABEL_JOB_ERROR", "PROVIDER_UNCERTAIN"];

export async function runLabelJob(db: PrismaClient, runtime: LabelRuntime, job: BillingJob) {
  if (job.kind !== "LABEL_GENERATE" || !job.claimToken || !job.leaseUntil || job.leaseUntil <= new Date()) return { ok: true as const };
  const label = await db.shippingLabel.findUnique({ where: { id: job.subjectId } });
  if (!label || !pendingStates.includes(label.state)) {
    await finishJob(db, job, label?.tenantId, async () => {});
    return { ok: true as const };
  }
  let saving = false;
  try {
    const work = await begin(db, runtime, label, job);
    if (!work) return { ok: true as const };
    const official = work.access && await getOfficialLabel(work.access.adapter, work.operation,
      { awb: work.row.awb, providerRef: work.row.providerRef }, work.access.secrets, work.row.environment, label.id, runtime.courier.timeoutMs);
    const internal = !official ? await buildMerchant(db, label, work.row, work.merchant) : undefined;
    const document = official ?? internal!;
    const size = await validateLabelPdf(document.bytes, internal?.format);
    const vault = runtime.vault;
    if (!vault) throw problem("LABEL_STORAGE_UNAVAILABLE");
    saving = true;
    const asset = vault.seal({ tenantId: label.tenantId, labelId: label.id }, document.bytes, document.originalFilename);
    const providerExpiresAt = official?.expiresAt ?? null;
    const expiresAt = new Date(Math.min(Date.now() + 30 * day, providerExpiresAt?.valueOf() ?? Infinity));
    await finishJob(db, job, label.tenantId, async (tx) => {
      const { row } = await eligible(tx, runtime, label);
      if (work.access) await officialAccess(tx, runtime, label, row);
      await tx.shippingLabelAsset.create({ data: asset });
      await tx.shippingLabel.update({ where: { id: label.id }, data: {
        state: "READY", mimeType: labelMediaType, byteSize: document.bytes.byteLength, ...size, expiresAt, providerExpiresAt,
        providerLabelRef: official?.providerLabelRef, providerMetadata: official?.metadata,
      } });
      await recordJobEvent(tx, label, job.id, "SHIPPING_LABEL_READY");
    });
    return { ok: true as const };
  } catch (error) {
    const result = await finishJob(db, job, label.tenantId, async (tx) => {
      const current = await tx.shippingLabel.findUniqueOrThrow({ where: { id: label.id } });
      const code = error instanceof ApiError && knownErrors.has(error.code) ? error.code :
        error instanceof ProviderFault && ["TIMEOUT", "RATE_LIMITED", "UNAVAILABLE"].includes(error.code) ? "PROVIDER_TEMPORARY" :
          !saving && current.type === officialKind && current.dispatchedAt ? "INVALID_PROVIDER_PDF" : "LABEL_STORAGE_FAILURE";
      const outcome = current.dispatchMode === "MAY_CREATE" && code !== "PROVIDER_LABEL_EXPIRED" ? "PROVIDER_UNCERTAIN" : code;
      const retry = temporary.includes(outcome) && job.attempts < maxJobAttempts;
      const state = retry ? "PENDING" : outcome === "PROVIDER_LABEL_EXPIRED" ? "EXPIRED" :
        ["LABEL_STORAGE_UNAVAILABLE", "LABEL_PROVIDER_UNVERIFIED", "LABEL_SHIPMENT_INELIGIBLE", "LABEL_ACCESS_CHANGED", "PROVIDER_UNCERTAIN"].includes(outcome)
          ? "UNAVAILABLE" : "FAILED";
      const releaseVariant = (state === "EXPIRED" && current.dispatchMode !== "MAY_CREATE") ||
        (state === "UNAVAILABLE" && !current.dispatchedAt);
      await tx.shippingLabel.update({ where: { id: label.id }, data: { state, errorCode: outcome,
        ...(releaseVariant && { activeKey: null }),
      } });
      await recordJobEvent(tx, current, job.id, "SHIPPING_LABEL_ATTEMPT_FAILED", outcome, code !== outcome ? code : undefined);
      return { dead: !retry, code: outcome, retryAt: new Date(Date.now() + Math.min(3600_000, 30_000 * 2 ** (job.attempts - 1))) };
    });
    return result ? { ok: false as const, code: "LABEL_ATTEMPT_FAILED" } : { ok: true as const };
  }
}

export const retryCandidate = (code?: string | null) => retryable.includes(code ?? "") || code === "LEASE_EXPIRED";

export async function retryShippingLabel(tx: Prisma.TransactionClient, runtime: LabelRuntime, label: ShippingLabel) {
  const job = await tx.billingJob.findUnique({ where: { dedupeKey: labelJobKey(label.id) } });
  if (!job || job.state !== "DEAD" || !retryCandidate(job.lastError)) {
    throw problem("LABEL_RETRY_UNAVAILABLE");
  }
  const { row } = await eligible(tx, runtime, label);
  if (label.type === officialKind) {
    const { adapter } = await officialAccess(tx, runtime, label, row);
    if (label.dispatchMode === "MAY_CREATE" && (!adapter.findLabel || adapter.version !== label.dispatchVersion)) {
      throw problem("LABEL_RETRY_UNAVAILABLE");
    }
  }
  const reset = await tx.billingJob.updateMany({ where: { id: job.id, state: "DEAD" }, data: {
    state: "QUEUED", attempts: 0, lastError: null, runAt: new Date(),
  } });
  if (!reset.count) throw problem("LABEL_RETRY_UNAVAILABLE");
  await tx.shippingLabel.update({ where: { id: label.id }, data: { state: "PENDING", errorCode: null } });
}

export async function purgeExpiredLabels(db: PrismaClient, deadline: number) {
  const rows = await db.shippingLabel.findMany({ where: { state: "READY", expiresAt: { lte: new Date() } },
    orderBy: { expiresAt: "asc" }, take: 20, select: { id: true, tenantId: true } });
  for (const row of rows) {
    if (Date.now() >= deadline) return;
    await db.$transaction(async (tx) => {
      await lockTenant(tx, row.tenantId);
      const label = await tx.shippingLabel.findFirst({ where: { ...row, state: "READY", expiresAt: { lte: new Date() } } });
      if (label) await expire(tx, label);
    }, { isolationLevel: "ReadCommitted" });
  }
}

export async function settleDeadLabelJobs(db: PrismaClient, deadline: number) {
  const rows = await db.$queryRaw<{ id: string; tenantId: string; jobId: string }[]>`
    SELECT l.id, l.tenant_id AS tenantId, j.id AS jobId
    FROM billing_jobs j JOIN shipping_labels l ON l.id = j.subject_id
    WHERE j.kind = 'LABEL_GENERATE' AND j.state = 'DEAD' AND l.state IN ('PENDING','PROCESSING')
    ORDER BY j.updated_at, j.id LIMIT 20`;
  for (const row of rows) {
    if (Date.now() >= deadline) return;
    await db.$transaction(async (tx) => {
      await lockTenant(tx, row.tenantId);
      const job = await tx.billingJob.findUnique({ where: { id: row.jobId } });
      const label = await tx.shippingLabel.findUnique({ where: { tenantId_id: { tenantId: row.tenantId, id: row.id } } });
      if (!job || job.state !== "DEAD" || !label || !pendingStates.includes(label.state)) return;
      const code = label.dispatchMode === "MAY_CREATE" ? "PROVIDER_UNCERTAIN" :
        job.lastError === "LEASE_EXPIRED" ? "LABEL_LEASE_EXHAUSTED" : "LABEL_JOB_ERROR";
      await tx.shippingLabel.update({ where: { id: row.id }, data: { state: code === "PROVIDER_UNCERTAIN" ? "UNAVAILABLE" : "FAILED", errorCode: code } });
      await recordJobEvent(tx, label, row.jobId, "SHIPPING_LABEL_ATTEMPT_FAILED", code);
    }, { isolationLevel: "ReadCommitted" });
  }
}

export const effectiveState = (row: { state: string; expiresAt: Date | null }) =>
  row.state === "READY" && row.expiresAt && row.expiresAt <= new Date() ? "EXPIRED" : row.state;
