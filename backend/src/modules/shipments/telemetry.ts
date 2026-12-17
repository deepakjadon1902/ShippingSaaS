import { performance } from "node:perf_hooks";
import type { CourierCapabilityKind } from "../../generated/prisma/enums.js";
import type { CourierRuntime } from "./credentials.js";
import { callProvider, providerCode, safeFailure, TrackingFault, type ProviderAdapter, type TrackingFaultCode } from "./providers.js";

type Operation = CourierCapabilityKind | "BOOKING_LOOKUP" | "PICKUP_LOOKUP" | "CANCELLATION_LOOKUP" | "LABEL_LOOKUP" | "HEALTH";
type Outcome = "SUCCESS" | "PENDING" | "UNCERTAIN" | "INVALID_SIGNATURE" | "UNAVAILABLE" | "REJECTED";
const trackingErrors = new Set<TrackingFaultCode>(["AUTHENTICATION", "CONFIGURATION", "RATE_LIMITED", "TRANSIENT", "PERMANENT", "INVALID_RESPONSE"]);

export async function courierCall<T>(runtime: CourierRuntime, adapter: ProviderAdapter, operation: Operation, requestId: string,
  task: (signal: AbortSignal) => Promise<T>, classify?: (value: T) => { outcome: Outcome; code?: string }) {
  const started = performance.now();
  const safeId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId) ? requestId : undefined;
  function log(outcome: string, code?: string) {
    runtime.logger?.info({ event: "courier.call", provider: adapter.code, adapterVersion: adapter.version, courierEnvironment: adapter.environment,
      operation, requestId: safeId, elapsedMs: Math.round(performance.now() - started), outcome, code }, "Courier operation completed");
  }
  try {
    const result = await callProvider(task, runtime.timeoutMs);
    const summary = classify?.(result);
    log(summary?.outcome ?? "SUCCESS", safeFailure.safeParse(summary?.code).data);
    return result;
  } catch (error) {
    log("FAILED", error instanceof TrackingFault && trackingErrors.has(error.code) ? error.code : providerCode(error));
    throw error;
  }
}
