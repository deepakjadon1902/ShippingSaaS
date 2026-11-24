import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { authApi, type LoginFields } from "@/services/auth-api";
import { AuthField, AuthLayout, Notice, Submit, textLink, useAuthForm } from "./forms";

export function Login() {
  const form = useAuthForm<LoginFields>({ email: "", password: "" });
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const reason = search.get("error");
  const options = useQuery({ queryKey: ["auth", "capabilities"], queryFn: ({ signal }) => authApi.capabilities(signal) });
  return <AuthLayout title="Sign in" help="Access your BrajMart Shipping account."
    footer={<>New to BrajMart Shipping? <Link className={textLink} to="/register">Create an account</Link></>}>
    <div className="space-y-4">
      {location.state?.passwordReset === true && <Notice>Your password was updated. Sign in with your new password.</Notice>}
      {reason === "google_link_required" && <Notice error>Sign in with your password, then connect Google from your account.</Notice>}
      {reason === "google_failed" && <Notice error>Google sign-in could not be completed. Start again or use your password.</Notice>}
      {form.error && <Notice error>{form.error}</Notice>}
      <form className="space-y-4" onSubmit={form.submit(async (fields) => {
        await authApi.login(fields);
        void navigate("/account", { replace: true });
      })}>
        <AuthField label="Email address" type="email" autoComplete="email" required
          error={form.formState.errors.email?.message} field={form.register("email")} />
        <AuthField label="Password" type="password" autoComplete="current-password" required
          error={form.formState.errors.password?.message} field={form.register("password")} />
        <div className="text-right text-sm"><Link to="/forgot-password" className={textLink}>Forgot password?</Link></div>
        <Submit busy={form.formState.isSubmitting}>Sign in</Submit>
      </form>
      {options.data?.googleEnabled && <Button type="button" variant="outline" className="w-full"
        onClick={() => window.location.assign(authApi.googleUrl)}>Continue with Google</Button>}
    </div>
  </AuthLayout>;
}
