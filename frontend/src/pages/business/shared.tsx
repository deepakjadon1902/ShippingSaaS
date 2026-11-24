import type { ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api-client";
import type { TenantContext } from "@/services/tenant-api";
import { errorMessage, Notice, textLink } from "../auth/forms";

export const businessQuery = ["businesses"] as const;
export const activeQuery = [...businessQuery, "active"] as const;
export const detailQuery = (id: string) => [...businessQuery, "detail", id] as const;
export const roleNames = { OWNER: "Owner", MANAGER: "Manager", OPERATOR: "Operator", VIEWER: "Viewer" };
export const statusNames = { PENDING: "Pending activation", ACTIVE: "Active", SUSPENDED: "Suspended", ARCHIVED: "Archived" };
export const selectStyle = "min-h-11 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-50 focus-visible:outline-2 focus-visible:outline-teal-300";

export function Allowed({ context, permission, children }: { context: TenantContext; permission: string; children: ReactNode }) {
  return context.permissions.includes(permission) && children;
}

export function BusinessError({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  if (error instanceof ApiError && error.details.status === 401) return <Navigate to="/login" replace />;
  const inaccessible = error instanceof ApiError && [403, 404].includes(error.details.status);
  return <div className="space-y-3">
    <Notice error>{inaccessible ? "You don’t have access to this business or it is unavailable." : errorMessage(error)}</Notice>
    {inaccessible ? <Link className={textLink} to="/businesses">Choose another business</Link>
      : onRetry && <Button variant="outline" onClick={onRetry}>Try again</Button>}
  </div>;
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="rounded-xl border border-slate-700 bg-slate-950/40 p-4 sm:p-6">
    <h2 className="mb-4 text-lg font-semibold text-slate-50">{title}</h2>
    {children}
  </section>;
}
