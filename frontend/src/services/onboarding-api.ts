import { z } from "zod";
import { sessionMutation, sessionUpload } from "./auth-api";
import { api } from "./browser-api";

export const onboardingState = z.enum(["REGISTERED", "EMAIL_VERIFICATION", "PENDING_APPROVAL", "INFORMATION_REQUESTED", "REJECTED",
  "ADMIN_APPROVED", "PLAN_ASSIGNED", "SERVICES_ASSIGNED", "PAYMENT_PENDING", "ACTIVE"]);
export const tenantStatus = z.enum(["PENDING", "ACTIVE", "SUSPENDED", "ARCHIVED"]);
export const verificationStatus = z.enum(["PENDING_VERIFICATION", "VERIFIED", "REJECTED", "ADDITIONAL_INFORMATION_REQUIRED", "SUSPENDED"]);
export const businessTypes = ["SOLE_PROPRIETOR", "PARTNERSHIP", "LLP", "COMPANY", "OTHER"] as const;
export const capabilities = ["TRACKING", "SERVICEABILITY", "RATES", "SHIPMENT_BOOKING", "PICKUP", "CANCELLATION", "LABEL_RETRIEVAL", "WEBHOOKS"] as const;
const planChoice = z.object({ id: z.uuid(), name: z.string(), description: z.string(), serviceLimit: z.number() });
const plan = planChoice.extend({ code: z.string(), proposedMonthlyPrice: z.string(), enabled: z.boolean() });
const providerIdentity = z.object({ id: z.uuid(), name: z.string(), enabled: z.boolean() });
const provider = providerIdentity.extend({ code: z.string(), capabilities: z.array(z.object({
  kind: z.enum(capabilities), enabled: z.boolean(), verifiedAt: z.string(),
})) });
const tenant = z.object({ id: z.uuid(), name: z.string(), status: tenantStatus, verificationStatus });
const tenantSummary = z.object({ id: z.uuid(), name: z.string(), status: tenantStatus });
const document = z.object({ id: z.uuid(), category: z.enum(["AADHAAR", "BUSINESS_PAN", "CIN", "GST_CERTIFICATE", "BUSINESS_REGISTRATION", "OTHER"]),
  originalFilename: z.string(), extension: z.string(), mimeType: z.string(), byteSize: z.number(), sha256: z.string(),
  createdAt: z.string(), updatedAt: z.string(), uploader: z.object({ id: z.uuid(), name: z.string(), email: z.string() }) });
const submission = z.object({
  revision: z.number(), legalName: z.string(), contactName: z.string(), email: z.string(), phone: z.string(),
  businessType: z.enum(businessTypes), address: z.string(), gstin: z.string().nullable(), monthlyVolume: z.number(),
  requestedPlanId: z.uuid().nullable(), requestedPlan: z.object({ name: z.string() }).nullable(),
  response: z.string().nullable(), reviewNote: z.string().nullable(), createdAt: z.string(), emailVerifiedAt: z.string(),
});
const detail = z.object({
  tenant, application: z.object({
    state: onboardingState, reviewNote: z.string().nullable(), submittedAt: z.string().nullable(),
    planName: z.string().nullable(), serviceLimit: z.number().nullable(), assignedPlanId: z.uuid().nullable(),
    owner: z.object({ name: z.string(), email: z.string(), phone: z.string().nullable(), emailVerifiedAt: z.string().nullable() }),
    latest: submission.nullable(),
  }).nullable(),
  assignments: z.array(z.object({ active: z.boolean(), provider: providerIdentity })), documents: z.array(document),
  plans: z.array(planChoice), emailVerified: z.boolean(),
});
const summary = z.object({ tenant: tenantSummary, verificationStatus, state: onboardingState, submittedAt: z.string().nullable(), planName: z.string().nullable() });
const event = z.object({
  id: z.uuid(), action: z.string(), createdAt: z.string(), requestId: z.string().optional(),
  actor: z.object({ id: z.uuid(), name: z.string() }).nullable().optional(),
  actorRole: z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"]).nullable().optional(),
  detail: z.object({ from: onboardingState.nullable().optional(), to: onboardingState.optional(), planName: z.string().optional() }).nullable(),
});

export type ApplicationDetail = z.infer<typeof detail>;
export type ApplicationSnapshot = z.infer<typeof submission>;
export type Plan = z.infer<typeof plan>;
export type Provider = z.infer<typeof provider>;
export type TenantDocument = z.infer<typeof document>;
export type BusinessType = (typeof businessTypes)[number];
export type Capability = (typeof capabilities)[number];
export type ApplicationInput = Pick<ApplicationSnapshot, "legalName" | "contactName" | "phone" | "businessType" |
  "address" | "gstin" | "monthlyVolume" | "requestedPlanId" | "response">;
export type Review = { decision: "APPROVE"; revision: number } |
  { decision: "REJECT" | "REQUEST_INFORMATION"; revision: number; reason: string };
export type PlanFields = Pick<Plan, "name" | "description" | "proposedMonthlyPrice" | "serviceLimit" | "enabled">;
export type ProviderFields = Pick<Provider, "name" | "enabled">;

function paged<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, values: Record<string, string | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  return api.request(`${path}?${query}`, z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}
const pathFor = (tenantId: string) => `/platform/applications/${encodeURIComponent(tenantId)}`;
const ownerPath = (tenantId: string) => `/tenants/${encodeURIComponent(tenantId)}/onboarding`;
const documentsPath = (tenantId: string) => `/tenants/${encodeURIComponent(tenantId)}/documents`;
const command = (path: string, method: "POST" | "PUT" | "PATCH", data: unknown) =>
  sessionMutation(path, z.void(), method, data, crypto.randomUUID());

export const onboardingApi = {
  owner: (tenantId: string, signal: AbortSignal) => api.request(ownerPath(tenantId), detail, { signal }),
  submit: (tenantId: string, input: ApplicationInput) => command(ownerPath(tenantId), "POST", input),
  uploadDocument: (tenantId: string, category: TenantDocument["category"], file: File) =>
    sessionUpload(`${documentsPath(tenantId)}?${new URLSearchParams({ category, filename: file.name })}`, document, file, file.type),
  documentUrl: (tenantId: string, documentId: string) => `${documentsPath(tenantId)}/${encodeURIComponent(documentId)}/download`,
  adminDocumentUrl: (tenantId: string, documentId: string) => `/platform/applications/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(documentId)}/download`,
  list: (signal: AbortSignal, cursor?: string, q?: string, state?: string) =>
    paged("/platform/applications", summary, signal, { cursor, q, state }),
  detail: (tenantId: string, signal: AbortSignal) => api.request(pathFor(tenantId), detail, { signal }),
  history: (tenantId: string, signal: AbortSignal, cursor?: string, admin = false) =>
    paged(`${admin ? pathFor(tenantId) : ownerPath(tenantId)}/history`, event, signal, { cursor }),
  submissions: (tenantId: string, signal: AbortSignal, before?: string) =>
    paged(`${pathFor(tenantId)}/submissions`, submission, signal, { before }),
  review: (id: string, input: Review) => command(`${pathFor(id)}/review`, "POST", input),
  assignPlan: (id: string, planId: string) => command(`${pathFor(id)}/plan`, "PUT", { planId }),
  assignProvider: (id: string, providerId: string) => command(`${pathFor(id)}/assignments`, "POST", { providerId }),
  setAssignment: (id: string, providerId: string, active: boolean) =>
    command(`${pathFor(id)}/assignments/${encodeURIComponent(providerId)}`, "PATCH", { active }),
  paymentPending: (id: string) => command(`${pathFor(id)}/payment-pending`, "POST", {}),
  tenantStatus: (id: string, status: "ACTIVE" | "SUSPENDED") =>
    sessionMutation(`/platform/tenants/${encodeURIComponent(id)}/status`, tenant, "PATCH", { status }),
  plans: (signal: AbortSignal, cursor?: string, limit?: string) => paged("/platform/plans", plan, signal, { cursor, limit }),
  providers: (signal: AbortSignal, cursor?: string, limit?: string) => paged("/platform/providers", provider, signal, { cursor, limit }),
  savePlan: (data: PlanFields, target: { id: string } | { code: string }) => "id" in target
    ? sessionMutation(`/platform/plans/${encodeURIComponent(target.id)}`, plan, "PUT", data)
    : sessionMutation("/platform/plans", plan, "POST", { ...data, code: target.code }),
  saveProvider: (data: ProviderFields, target: { id: string } | { code: string }) => "id" in target
    ? sessionMutation(`/platform/providers/${encodeURIComponent(target.id)}`, provider, "PUT", data)
    : sessionMutation("/platform/providers", provider, "POST", { ...data, code: target.code }),
  setCapability: (id: string, kind: Capability, enabled: boolean) =>
    sessionMutation(`/platform/providers/${encodeURIComponent(id)}/capabilities/${kind}`, z.void(), "PATCH", { enabled }),
};
