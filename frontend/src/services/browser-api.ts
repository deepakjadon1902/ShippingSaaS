import { normalizeApiBase } from "../config/api-base";
import { createApiClient } from "./api-client";

// Keep local development on the Vite proxy even when the shared .env also
// contains the hosted API origin used by production builds.
export const apiBaseUrl = normalizeApiBase(
  import.meta.env.PROD ? import.meta.env.VITE_API_BASE_URL : undefined,
  import.meta.env.PROD && import.meta.env.MODE !== "integration",
);
export const api = createApiClient({ baseUrl: apiBaseUrl });
