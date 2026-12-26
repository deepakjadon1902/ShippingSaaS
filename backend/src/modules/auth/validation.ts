import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";

export const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const password = z.string().min(12, "Use at least 12 characters.").max(128, "Use at most 128 characters.");
const credentialsPassword = z.string().min(1).max(128);
const confirmation = z.string().max(128);

export const registerInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email,
  phone: z.string().trim().regex(/^\+?[0-9 .()-]{8,24}$/)
    .transform((value) => value.replace(/[ .()-]/g, ""))
    .pipe(z.string().regex(/^\+?[0-9]{8,15}$/, "Enter a valid phone number.")),
  businessName: z.string().trim().min(2).max(160),
  password,
  passwordConfirmation: confirmation,
}).refine((value) => value.password === value.passwordConfirmation, {
  path: ["passwordConfirmation"], message: "Passwords must match.",
});

export const loginInput = z.strictObject({ email, password: credentialsPassword, admin: z.boolean().optional() });
export const emailInput = z.strictObject({ email });
export const resetOtpInput = z.strictObject({ email, otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your email.") });
export const tokenInput = z.strictObject({ token: opaque });
export const linkInput = z.strictObject({ password: credentialsPassword });
export const resetInput = tokenInput.extend({ password, passwordConfirmation: confirmation })
  .refine((value) => value.password === value.passwordConfirmation, {
    path: ["passwordConfirmation"], message: "Passwords must match.",
  });
export const changePasswordInput = z.strictObject({
  currentPassword: credentialsPassword,
  password,
  passwordConfirmation: confirmation,
}).refine((value) => value.password === value.passwordConfirmation, {
  path: ["passwordConfirmation"], message: "Passwords must match.",
});

export function validate<T>(schema: z.ZodType<T>, input: unknown, nestedFields = false) {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const parts = nestedFields && issue.path[0] === "order" ? issue.path.slice(1) : issue.path;
    const key = nestedFields ? parts.join(".") : parts[0];
    if (typeof key !== "string") continue;
    // Only use schema field names and fixed messages, including for sensitive input.
    fieldErrors[key] = [issue.message];
  }
  throw new ApiError(422, "VALIDATION_FAILED", "Check the submitted fields.", { fieldErrors });
}
