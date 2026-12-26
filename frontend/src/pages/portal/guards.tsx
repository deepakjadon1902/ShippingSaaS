import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import type { ReactNode } from "react";
import { ApiError } from "@/services/api-client";
import { authApi, type AccountIdentity } from "@/services/auth-api";
import { PortalFailure, PortalMessage } from "./PortalShell";

export const isUnauthorized = (error: unknown) => error instanceof ApiError && error.details.status === 401;

export function AccessDenied({ back }: { back: string }) {
  return <PortalMessage title="Access denied">
    <p role="alert">Your current permissions do not include this page.</p>
    <Link className="shipping-button secondary" to={back}>Go to overview</Link>
  </PortalMessage>;
}

export function RequireAccount({ children, loginPath = "/login" }: {
  children: (account: AccountIdentity) => ReactNode; loginPath?: string;
}) {
  const identity = useQuery({
    queryKey: ["auth", "account"], queryFn: ({ signal }) => authApi.account(signal),
    gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  if (isUnauthorized(identity.error)) return <Navigate to={loginPath} replace />;
  if (identity.error) return <main className="portal-gate light-ui">
    <PortalFailure error={identity.error} retry={() => { void identity.refetch(); }} />
  </main>;
  if (identity.isPending || (identity.isFetching && !identity.isFetchedAfterMount)) return <main className="portal-gate light-ui">
    <p role="status">Checking your session…</p>
  </main>;
  return children(identity.data);
}
