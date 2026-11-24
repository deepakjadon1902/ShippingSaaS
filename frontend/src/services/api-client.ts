import { z } from "zod";

const errorResponse = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
  }),
});

interface ApiErrorDetails {
  status: number;
  code: string;
  requestId?: string;
  fieldErrors?: Record<string, string[]>;
}

export class ApiError extends Error {
  constructor(message: string, public readonly details: ApiErrorDetails) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  signal?: AbortSignal;
  body?: unknown;
  upload?: { body: Blob; contentType: string };
  csrfToken?: string;
  idempotencyKey?: string;
}

interface ClientOptions {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  onUnauthorized?: (error: ApiError) => void;
}

export function createApiClient({ baseUrl = "", fetch = globalThis.fetch, onUnauthorized }: ClientOptions = {}) {
    async function send(path: string, options: RequestOptions, accept: string) {
      const apiPath = `/api/v1${path}`;
      if (
        !path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.includes("#") ||
        !new URL(apiPath, "https://api.invalid").pathname.startsWith("/api/v1/")
      ) {
        throw new TypeError("API paths must be relative to /api/v1.");
      }
      const headers = new Headers({ Accept: accept });
      if (options.upload) headers.set("Content-Type", options.upload.contentType);
      else if (options.body !== undefined) headers.set("Content-Type", "application/json");
      if (options.csrfToken) headers.set("X-CSRF-Token", options.csrfToken);
      if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);
      const body = options.upload?.body ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
      let response: Response;
      try {
        response = await fetch(`${baseUrl}${apiPath}`, {
          method: options.method ?? "GET",
          body,
          headers,
          credentials: "include",
          cache: "no-store",
          redirect: "error",
          signal: options.signal,
        });
      } catch (cause) {
        if (options.signal?.aborted) throw cause;
        throw new ApiError("The shipping API could not be reached.", { status: 0, code: "NETWORK_ERROR" });
      }
      return response;
    }

    async function readJson(response: Response, signal?: AbortSignal): Promise<unknown> {
      let payload: unknown;
      if (response.status !== 204) {
        try {
          payload = await response.json();
        } catch (cause) {
          if (signal?.aborted) throw cause;
        }
      }
      return payload;
    }

    function check(response: Response, payload: unknown) {
      const requestId = response.headers.get("X-Request-ID") ?? undefined;
      if (!response.ok) {
        const parsed = errorResponse.safeParse(payload);
        const details = parsed.success ? parsed.data.error : undefined;
        const error = new ApiError(
          details?.message ?? "The API could not complete the request.",
          {
            status: response.status,
            code: details?.code ?? "HTTP_ERROR",
            requestId: requestId ?? details?.requestId,
            fieldErrors: details?.fieldErrors,
          },
        );
        if (response.status === 401) onUnauthorized?.(error);
        throw error;
      }
      return requestId;
    }

  return {
    async request<Output>(path: string, schema: z.ZodType<Output>, options: RequestOptions = {}): Promise<Output> {
      const response = await send(path, options, "application/json");
      const payload = await readJson(response, options.signal);
      const requestId = check(response, payload);
      const envelope = z.object({ data: schema }).safeParse(response.status === 204 ? { data: undefined } : payload);
      if (!envelope.success) {
        throw new ApiError("The API returned an unexpected response.", {
          status: response.status,
          code: "INVALID_RESPONSE",
          requestId,
        });
      }
      return envelope.data.data;
    },
    async download(path: string, contentType: string) {
      const response = await send(path, {}, contentType);
      const requestId = check(response, response.ok ? undefined : await readJson(response));
      if (response.headers.get("Content-Type")?.split(";")[0] !== contentType) {
        throw new ApiError("The API returned an unexpected file.", { status: response.status, code: "INVALID_RESPONSE", requestId });
      }
      return response.blob();
    },
  };
}
