import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router";
import { GoogleButton } from "@/components/ui/google-button";
import { authApi, type RegisterFields } from "@/services/auth-api";
import { AuthDivider, AuthField, AuthLayout, Notice, Submit, textLink, useAuthForm } from "./forms";

export function Register() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const options = useQuery({ queryKey: ["auth", "capabilities"], queryFn: ({ signal }) => authApi.capabilities(signal) });
  const form = useAuthForm<RegisterFields>({
    name: "", email: "", phone: "", businessName: "", password: "", passwordConfirmation: "",
  });
  return <AuthLayout title="Create your account" help="Enter your details to register as a business owner."
    footer={<>Already registered? <Link className={textLink} to="/login">Sign in</Link></>}>
    <div className="space-y-6">
      {search.get("error") === "google_failed" && <Notice error>Google sign-up could not be completed. Start again or use the form below.</Notice>}
      {form.error && <Notice error>{form.error}</Notice>}
      {options.data?.googleEnabled && <>
        <GoogleButton onClick={() => window.location.assign(authApi.googleUrl("/onboarding/register"))}>
          Continue with Google
        </GoogleButton>
        <AuthDivider label="or register with email" />
      </>}
      <form className="space-y-5" onSubmit={form.submit(async (fields) => {
      if (fields.password !== fields.passwordConfirmation) {
        form.setError("passwordConfirmation", { message: "Passwords must match." }, { shouldFocus: true });
        return;
      }
      const result = await authApi.register(fields);
      void navigate("/verify-email", { state: { emailDelivery: result.emailDelivery }, replace: true });
    })}>
      <AuthField label="Full name" autoComplete="name" minLength={2} maxLength={100} required
        error={form.formState.errors.name?.message} field={form.register("name")} />
      <AuthField label="Business name" autoComplete="organization" minLength={2} maxLength={160} required
        error={form.formState.errors.businessName?.message} field={form.register("businessName")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AuthField label="Email address" type="email" autoComplete="email" maxLength={254} required
          error={form.formState.errors.email?.message} field={form.register("email")} />
        <AuthField label="Phone number" type="tel" autoComplete="tel" maxLength={24} required
          error={form.formState.errors.phone?.message} field={form.register("phone")} />
      </div>
      <AuthField label="Password" type="password" autoComplete="new-password" minLength={12} maxLength={128}
        placeholder="At least 12 characters" required error={form.formState.errors.password?.message}
        field={form.register("password")} />
      <AuthField label="Confirm password" type="password" autoComplete="new-password" maxLength={128} required
        error={form.formState.errors.passwordConfirmation?.message} field={form.register("passwordConfirmation")} />
        <Submit busy={form.formState.isSubmitting}>Create account</Submit>
      </form>
    </div>
  </AuthLayout>;
}
