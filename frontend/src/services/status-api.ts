import { z } from "zod";
import { api } from "./browser-api";

export const statusApi = {
  liveness: (signal: AbortSignal) => api.request("/health/live", z.object({ status: z.literal("ok") }), { signal }),
  readiness: (signal: AbortSignal) => api.request("/health/ready", z.object({ status: z.literal("ready") }), { signal }),
};
