import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { GoogleButton } from "@/components/ui/google-button";
import { ApiError } from "@/services/api-client";
import { authApi, type LoginFields } from "@/services/auth-api";
import { platformApi } from "@/services/platform-api";
import { AuthDivider, AuthField, AuthLayout, Notice, Submit, textLink, useAuthForm } from "./forms";

export function Login({ admin = false }: { admin?: boolean }) {
  const form = useAuthForm<LoginFields>({ email: "", password: "" });
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const reason = search.get("error");
  const options = useQuery({ queryKey: ["auth", "capabilities"], queryFn: ({ signal }) => authApi.capabilities(signal) });
  return <AuthLayout title={admin ? "Platform sign in" : "Sign in"}
    help={admin ? "Sign in with a verified platform administrator account." : "Access your BrajMart Shipping account."}
    footer={admin ? <>Merchant account? <Link className={textLink} to="/login">Sign in here</Link></> :
      <>New to BrajMart Shipping? <Link className={textLink} to="/register">Create an account</Link></>}>
    <div className="space-y-6">
      {location.state?.passwordReset === true && <Notice>Your password was updated. Sign in with your new password.</Notice>}
      {reason === "admin_required" && <Notice error>This account is not provisioned as a platform administrator. Use a provisioned admin account or ask a Super Administrator to grant platform access.</Notice>}
      {reason === "google_admin_required" && <Notice error>Use a provisioned platform administrator account. If you already have one, sign in with your password and connect Google from your account.</Notice>}
      {reason === "google_link_required" && <Notice error>Sign in with your password, then connect Google from your account.</Notice>}
      {reason === "google_failed" && <Notice error>Google sign-in could not be completed. Start again or use your password.</Notice>}
      {form.error && <Notice error>{form.error}</Notice>}
      <form className="space-y-5" onSubmit={form.submit(async (fields) => {
        await authApi.login(fields, admin);
        if (admin) {
          void navigate("/admin", { replace: true });
          return;
        }
        try {
          await platformApi.access(new AbortController().signal);
          void navigate("/admin", { replace: true });
        } catch (error) {
          if (!(error instanceof ApiError) || ![401, 403].includes(error.details.status)) throw error;
          void navigate("/onboarding/start", { replace: true });
        }
      })}>
        <AuthField label="Email address" type="email" autoComplete="email" required
          error={form.formState.errors.email?.message} field={form.register("email")} />
        <AuthField label="Password" type="password" autoComplete="current-password" required
          error={form.formState.errors.password?.message} field={form.register("password")} />
        <div className="text-right text-sm"><Link to="/forgot-password" className={textLink}>Forgot password?</Link></div>
        <Submit busy={form.formState.isSubmitting}>Sign in</Submit>
      </form>
      {options.data?.googleEnabled && <>
        <AuthDivider />
        <GoogleButton onClick={() => window.location.assign(authApi.googleUrl(admin ? "/admin" : "/onboarding/start"))}>
          Continue with Google
        </GoogleButton>
      </>}
    </div>
  </AuthLayout>;
}
