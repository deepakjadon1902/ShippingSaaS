import { z } from "zod";
import { ApiError } from "./api-client";
import { api, apiBaseUrl } from "./browser-api";

const account = z.object({
  id: z.string(), name: z.string(), email: z.string(), phone: z.string().nullable(),
  businessName: z.string().nullable(), emailVerified: z.boolean(), googleLinked: z.boolean(),
  passwordConfigured: z.boolean(),
});
const capabilities = z.object({ csrfToken: z.string().min(1), googleEnabled: z.boolean() });
const accepted = z.object({ status: z.literal("accepted") });
const registration = z.object({ emailDelivery: z.enum(["accepted", "unavailable"]) });
const resetToken = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const googleRedirect = z.object({
  authorizationUrl: z.url({ hostname: /^accounts\.google\.com$/, protocol: /^https$/ }),
});

export type AccountIdentity = z.infer<typeof account>;
export type LoginFields = { email: string; password: string };
export type RegisterFields = LoginFields & { name: string; phone: string; businessName: string; passwordConfirmation: string };
export type ResetFields = { password: string; passwordConfirmation: string };
export type ChangePasswordFields = { currentPassword: string; password: string; passwordConfirmation: string };
export type OAuthReturnPath = "/onboarding/start" | "/onboarding/register" | "/account" | "/businesses" | "/admin";

const csrf = (signal?: AbortSignal) => api.request("/auth/csrf", capabilities, { signal });

function browserOAuthBaseUrl() {
  if (apiBaseUrl || typeof window === "undefined") return apiBaseUrl;
  return window.location.hostname === "127.0.0.1"
    ? window.location.origin.replace("//127.0.0.1", "//localhost") : window.location.origin;
}

export async function sessionMutation<T>(
  path: string, schema: z.ZodType<T>, method: "POST" | "PUT" | "PATCH" | "DELETE", body: unknown = {}, idempotencyKey?: string,
) {
  async function send() {
    const { csrfToken } = await csrf();
    return api.request(path, schema, { method, csrfToken, body, idempotencyKey });
  }
  try {
    return await send();
  } catch (error) {
    if (error instanceof ApiError && error.details.code === "CSRF_INVALID") return send();
    throw error;
  }
}

export async function sessionUpload<T>(path: string, schema: z.ZodType<T>, file: File, contentType: string) {
  const send = async () => {
    const { csrfToken } = await csrf();
    return api.request(path, schema, { method: "POST", csrfToken, upload: { body: file, contentType } });
  };
  try { return await send(); } catch (error) {
    if (error instanceof ApiError && error.details.code === "CSRF_INVALID") return send();
    throw error;
  }
}

const post = <T>(path: string, schema: z.ZodType<T>, body?: unknown) =>
  sessionMutation(`/auth${path}`, schema, "POST", body);

export const authApi = {
  capabilities: async (signal: AbortSignal) => ({ googleEnabled: (await csrf(signal)).googleEnabled }),
  account: (signal: AbortSignal) => api.request("/auth/me", account, { signal }),
  login: (fields: LoginFields, admin = false) => post("/login", z.void(), { ...fields, ...(admin ? { admin: true } : {}) }),
  register: (fields: RegisterFields) => post("/register", registration, fields),
  logout: () => post("/logout", z.void()),
  verifyEmail: (token: string) => post("/verify-email", z.void(), { token }),
  resendVerification: (email: string) => post("/resend-verification", accepted, { email }),
  forgotPassword: (email: string) => post("/forgot-password", accepted, { email }),
  verifyResetOtp: (email: string, otp: string) => post("/forgot-password/verify", resetToken, { email, otp }),
  resetPassword: (token: string, fields: ResetFields) => post("/reset-password", z.void(), { token, ...fields }),
  changePassword: (fields: ChangePasswordFields) => post("/change-password", z.void(), fields),
  googleUrl: (returnTo: OAuthReturnPath = "/onboarding/start") =>
    `${browserOAuthBaseUrl()}/api/v1/auth/google?returnTo=${encodeURIComponent(returnTo)}`,
  connectGoogle: (password: string) => post("/google/link", googleRedirect, { password }),
};
