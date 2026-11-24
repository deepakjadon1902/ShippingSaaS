import { normalizeApiBase } from "../config/api-base";
import { createApiClient } from "./api-client";

export const apiBaseUrl = normalizeApiBase(
  import.meta.env.VITE_API_BASE_URL,
  import.meta.env.PROD && import.meta.env.MODE !== "integration",
);
export const api = createApiClient({ baseUrl: apiBaseUrl });
