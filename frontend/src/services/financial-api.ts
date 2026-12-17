import { z } from "zod";
import { api, apiBaseUrl } from "./browser-api";
import { sessionMutation } from "./auth-api";

const money = z.string().regex(/^-?\d+(?:\.\d{2})?$/);
const summary = z.object({ currency: z.literal("INR"), count: z.number(), expected: money, reported: money, received: money,
  deductions: money, discrepancy: money, openExceptions: z.number(), unmatchedRemittances: z.number(),
  statuses: z.array(z.object({ status: z.string(), count: z.number(), expected: money, reported: money, received: money, discrepancy: money })),
  providers: z.array(z.object({ providerId: z.uuid(), providerName: z.string(), count: z.number(), expected: money, reported: money, received: money, deductions: money })) });
const settlement = z.object({ id: z.uuid(), providerId: z.uuid(), providerName: z.string().nullable(), shipmentId: z.uuid(), awb: z.string().nullable(),
  trackingStatus: z.string(), orderId: z.uuid(), merchantNumber: z.string().nullable(), currency: z.literal("INR"), expectedAmount: money,
  collectedAmount: money.nullable(), reportedAmount: money, receivedAmount: money, deductionAmount: money, discrepancyAmount: money, status: z.string(),
  lastReconciledAt: z.string().nullable(), settledAt: z.string().nullable(), createdAt: z.string() });
const remittance = z.object({ id: z.uuid(), tenantId: z.uuid(), tenantName: z.string().nullable(), providerId: z.uuid(), providerName: z.string().nullable(),
  shipmentId: z.uuid().nullable(), settlementId: z.uuid().nullable(), source: z.string(), state: z.string(), verification: z.string(), awb: z.string(),
  externalReference: z.string().nullable(), grossAmount: money, deductionAmount: money, currency: z.literal("INR"), reportedAt: z.string(), evidenceRef: z.string(),
  note: z.string().nullable(), verifiedAt: z.string().nullable(), createdAt: z.string() });
const exception = z.object({ id: z.uuid(), tenantId: z.uuid(), providerId: z.uuid().nullable(), shipmentId: z.uuid().nullable(), remittanceId: z.uuid().nullable(),
  settlementId: z.uuid().nullable(), importId: z.uuid().nullable(), kind: z.string(), state: z.string(), awb: z.string().nullable(), expectedAmount: money.nullable(),
  reportedAmount: money.nullable(), currency: z.string().nullable(), reason: z.string(), resolution: z.string().nullable(), createdAt: z.string(), resolvedAt: z.string().nullable(), tenantName: z.string().nullable().optional() });
const page = <T extends z.ZodType>(row: T) => z.object({ items: z.array(row), nextCursor: z.string().nullable() });
const importView = z.object({ id: z.uuid(), providerId: z.uuid(), filename: z.string(), fileSize: z.number(), rowCount: z.number(), validRows: z.number(),
  invalidRows: z.number(), duplicateRows: z.number(), importedRows: z.number(), state: z.string(), errorCode: z.string().nullable(), createdAt: z.string(), confirmedAt: z.string().nullable(), expiresAt: z.string() });

export type FinancialSummary = z.infer<typeof summary>;
export type FinancialSettlement = z.infer<typeof settlement>;
export type FinancialRemittance = z.infer<typeof remittance>;
export type FinancialException = z.infer<typeof exception>;

function paged<T extends z.ZodType>(path: string, row: T, signal: AbortSignal, cursor?: string, filters: Record<string, string | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ cursor, ...filters })) if (value) query.set(key, value);
  return api.request(`${path}?${query}`, page(row), { signal });
}

const tenantPath = (tenant: string) => `/tenants/${encodeURIComponent(tenant)}/financial`;
const adminPath = "/platform/financial";

export const financialApi = {
  summary: (tenant: string, signal: AbortSignal, filters: Record<string, string | undefined> = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    return api.request(`${tenantPath(tenant)}/summary?${query}`, summary, { signal });
  },
  settlements: (tenant: string, signal: AbortSignal, cursor?: string) => paged(`${tenantPath(tenant)}/settlements`, settlement, signal, cursor),
  remittances: (tenant: string, signal: AbortSignal, cursor?: string) => paged(`${tenantPath(tenant)}/remittances`, remittance, signal, cursor),
  exceptions: (tenant: string, signal: AbortSignal, cursor?: string) => paged(`${tenantPath(tenant)}/exceptions`, exception, signal, cursor),
  imports: (tenant: string, signal: AbortSignal, cursor?: string) => paged(`${tenantPath(tenant)}/imports`, importView, signal, cursor),
  statementUrl: (tenant: string) => `${apiBaseUrl}/api/v1${tenantPath(tenant)}/statement.csv`,
  adminSummary: (signal: AbortSignal, filters: Record<string, string | undefined> = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    return api.request(`${adminPath}/summary?${query}`, summary, { signal });
  },
  adminRemittances: (signal: AbortSignal, cursor?: string) => paged(`${adminPath}/remittances`, remittance, signal, cursor),
  adminExceptions: (signal: AbortSignal, cursor?: string) => paged(`${adminPath}/exceptions`, exception, signal, cursor),
  adminImports: (signal: AbortSignal, cursor?: string) => paged(`${adminPath}/imports`, importView, signal, cursor),
  verify: (tenant: string, id: string, verified: boolean, reason: string) => sessionMutation(`${tenantPath(tenant)}/remittances/${encodeURIComponent(id)}/verify`, z.object({ id: z.uuid(), status: z.string() }), "POST", { verified, reason }),
  resolve: (tenant: string, id: string, state: "RESOLVED" | "REJECTED", resolution: string) => sessionMutation(`${tenantPath(tenant)}/exceptions/${encodeURIComponent(id)}/resolve`, z.object({ id: z.uuid(), state: z.string() }), "POST", { state, resolution }),
};
