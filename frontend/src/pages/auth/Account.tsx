import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api-client";
import { authApi, type ChangePasswordFields } from "@/services/auth-api";
import { clearSessionCache } from "@/services/session-cache";
import { AuthField, AuthLayout, errorMessage, Notice, Submit, textLink, useAuthForm } from "./forms";

function ConnectGoogle() {
  const options = useQuery({ queryKey: ["auth", "capabilities"], queryFn: ({ signal }) => authApi.capabilities(signal) });
  const form = useAuthForm({ password: "" });
  if (!options.data?.googleEnabled) return null;
  return <details className="rounded-xl border border-[#dce7e4] bg-[#f8fbfa] px-4 py-3 text-[#102632]">
    <summary className="cursor-pointer font-semibold text-[#102632]">Connect Google</summary>
    <p className="my-3 text-sm text-[#607177]">Confirm your password and choose the Google account with this email address.</p>
    <form className="space-y-3" onSubmit={form.submit(async ({ password }) => {
      const { authorizationUrl } = await authApi.connectGoogle(password);
      window.location.assign(authorizationUrl);
    })}>
      {form.error && <Notice error>{form.error}</Notice>}
      <AuthField label="Current password" type="password" autoComplete="current-password" required field={form.register("password")} />
      <Submit busy={form.formState.isSubmitting}>Continue to Google</Submit>
    </form>
  </details>;
}

function ChangePassword({ passwordConfigured }: { passwordConfigured: boolean }) {
  const form = useAuthForm<ChangePasswordFields>({ currentPassword: "", password: "", passwordConfirmation: "" });
  const [changed, setChanged] = useState(false);
  if (!passwordConfigured) return <Notice>Your account does not have a password yet. Use <Link className={textLink} to="/forgot-password">Forgot password</Link> to set one securely.</Notice>;
  return <section className="rounded-xl border border-[#dce7e4] bg-[#f8fbfa] p-4">
    <h2 className="text-base font-semibold text-[#102632]">Change password</h2>
    <p className="mt-1 text-sm text-[#607177]">Use at least 12 characters. Other active sessions will be signed out after saving.</p>
    {changed && <div className="mt-4"><Notice>Password changed successfully.</Notice></div>}
    <form className="mt-4 space-y-4" onSubmit={form.submit(async (fields) => {
      setChanged(false);
      if (fields.password !== fields.passwordConfirmation) {
        form.setError("passwordConfirmation", { message: "Passwords must match." }, { shouldFocus: true });
        return;
      }
      await authApi.changePassword(fields);
      form.reset();
      setChanged(true);
    })}>
      {form.error && <Notice error>{form.error}</Notice>}
      <AuthField label="Current password" type="password" autoComplete="current-password" required
        error={form.formState.errors.currentPassword?.message} field={form.register("currentPassword")} />
      <AuthField label="New password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required
        error={form.formState.errors.password?.message} field={form.register("password")} />
      <AuthField label="Confirm new password" type="password" autoComplete="new-password" maxLength={128} required
        error={form.formState.errors.passwordConfirmation?.message} field={form.register("passwordConfirmation")} />
      <Submit busy={form.formState.isSubmitting}>Save new password</Submit>
    </form>
  </section>;
}

export function Account() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const profile = useQuery({ queryKey: ["auth", "account"], queryFn: ({ signal }) => authApi.account(signal),
    refetchOnWindowFocus: true, gcTime: 0 });
  const signOut = async () => {
    await clearSessionCache(client);
    await navigate("/login", { replace: true });
  };
  const logout = useMutation({
    mutationFn: authApi.logout,
    onSuccess: signOut,
    onError: (error) => { if (error instanceof ApiError && error.details.status === 401) signOut(); },
  });
  const unauthenticated = profile.error instanceof ApiError && profile.error.details.status === 401;
  useEffect(() => {
    if (unauthenticated) void clearSessionCache(client);
  }, [client, unauthenticated]);
  if (unauthenticated) return <Navigate to="/login" replace />;
  return <AuthLayout title="Your account" help="Manage your sign-in and email verification.">
    {profile.isPending && <Notice>Checking your session…</Notice>}
    {profile.error && <div className="space-y-4">
      <Notice error>{errorMessage(profile.error)}</Notice>
      <Button type="button" variant="outline"
        className="border-[#b9cbc7] bg-white text-[#102632] hover:border-[#087d71] hover:bg-[#effbf8] hover:text-[#102632]"
        onClick={() => { void profile.refetch(); }}>Try again</Button>
    </div>}
    {profile.data && <div className="space-y-5">
      {search.get("error") === "google_failed" && <Notice error>Google could not be connected. You can try again.</Notice>}
      <dl className="grid gap-4 rounded-xl border border-[#243f4b] bg-[#102832] p-4 text-sm sm:grid-cols-2">
        <div><dt className="text-slate-300">Name</dt><dd className="mt-1 break-words font-semibold text-white">{profile.data.name}</dd></div>
        <div><dt className="text-slate-300">Email address</dt><dd className="mt-1 break-words font-semibold text-white">{profile.data.email}</dd></div>
        {profile.data.businessName && <div className="sm:col-span-2">
          <dt className="text-slate-300">Registered business name</dt>
          <dd className="mt-1 break-words font-semibold text-white">{profile.data.businessName}</dd>
        </div>}
      </dl>
      {profile.data.emailVerified ? <Notice>Your email address is verified.</Notice>
        : <Notice>Verify your email address. <Link className={textLink} to="/verify-email">Request a link</Link></Notice>}
      {profile.data.googleLinked && <p className="text-sm font-medium text-[#176b61]">Google sign-in is connected.</p>}
      <Link className={`block ${textLink}`} to="/businesses">Your businesses</Link>
      <Link className={`block ${textLink}`} to="/onboarding/start">Continue to your workspace</Link>
      {profile.data.emailVerified && profile.data.passwordConfigured && !profile.data.googleLinked && <ConnectGoogle />}
      {profile.data && <ChangePassword passwordConfigured={profile.data.passwordConfigured} />}
      {logout.error && <Notice error>{errorMessage(logout.error)}</Notice>}
      <Button type="button" variant="outline" disabled={logout.isPending}
        className="border-[#b9cbc7] bg-white text-[#102632] hover:border-[#087d71] hover:bg-[#effbf8] hover:text-[#102632]"
        onClick={() => logout.mutate()}>
        {logout.isPending ? "Signing out" : "Sign out"}
      </Button>
    </div>}
  </AuthLayout>;
}
