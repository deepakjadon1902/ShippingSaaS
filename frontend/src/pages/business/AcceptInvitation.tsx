import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { ApiError } from "@/services/api-client";
import { authApi } from "@/services/auth-api";
import { tenantApi } from "@/services/tenant-api";
import { AuthLayout, errorMessage, Notice, Submit, textLink, useAuthForm, useEmailToken } from "../auth/forms";
import { businessQuery } from "./shared";

export function AcceptInvitation() {
  const token = useEmailToken();
  const client = useQueryClient();
  const navigate = useNavigate();
  const account = useQuery({ queryKey: ["auth", "account"], queryFn: ({ signal }) => authApi.account(signal), gcTime: 0 });
  const form = useAuthForm<Record<string, never>>({});
  const unauthenticated = account.error instanceof ApiError && account.error.details.status === 401;
  return <AuthLayout title="Join a business" footer={<Link className={textLink} to="/businesses">Your businesses</Link>}>
    <div className="space-y-4">
      {!token && <Notice error>Open the invitation link to continue.</Notice>}
      {token && account.isPending && <Notice>Checking your account…</Notice>}
      {token && unauthenticated && <Notice>
        <Link className={textLink} to="/login">Sign in</Link> or <Link className={textLink} to="/register">create an account</Link> with the invited email, then reopen the invitation.
      </Notice>}
      {token && account.error && !unauthenticated && <Notice error>{errorMessage(account.error)}</Notice>}
      {token && account.data && !account.data.emailVerified && <Notice>
        <Link to="/verify-email" className={textLink}>Verify {account.data.email}</Link> and reopen the invitation.
      </Notice>}
      {token && account.data?.emailVerified && <form className="space-y-4" onSubmit={form.submit(async () => {
        await tenantApi.accept(token);
        await client.invalidateQueries({ queryKey: businessQuery });
        void navigate("/businesses", { replace: true });
      })}>
        <p className="break-words text-sm text-slate-300">Signed in as {account.data.email}</p>
        {form.error && <Notice error>{form.error}</Notice>}
        <Submit busy={form.formState.isSubmitting}>Accept invitation</Submit>
      </form>}
    </div>
  </AuthLayout>;
}
