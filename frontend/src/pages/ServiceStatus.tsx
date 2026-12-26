import { useQuery } from "@tanstack/react-query";
import { Activity, Database, PackageCheck, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api-client";
import { statusApi } from "@/services/status-api";
import { cn } from "@/utils/cn";

interface StatusRowProps {
  icon: LucideIcon;
  title: string;
  availableText: string;
  unavailableText: string;
  pending: boolean;
  error: unknown;
}

function retryTransientFailure(failureCount: number, error: unknown) {
  if (failureCount >= 3) return false;
  return !(error instanceof ApiError) || error.details.status === 0;
}

function StatusRow({ icon: Icon, title, availableText, unavailableText, pending, error }: StatusRowProps) {
  const label = pending ? "Checking" : error ? unavailableText : availableText;
  const requestId = error instanceof ApiError ? error.details.requestId : undefined;
  return (
    <li className="flex min-h-24 items-center gap-4 px-4 py-4 sm:px-6">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-slate-800 text-slate-300">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-slate-100">{title}</p>
        {requestId && <p className="mt-1 break-all text-xs text-slate-400">Request {requestId}</p>}
      </div>
      <span role="status" className={cn(
        "flex shrink-0 items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold",
        pending ? "bg-slate-800 text-slate-300" : error ? "bg-amber-950 text-amber-200" : "bg-teal-950 text-teal-200",
      )}>
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        {label}
      </span>
    </li>
  );
}

export function ServiceStatus() {
  const live = useQuery({
    queryKey: ["foundation", "liveness"],
    queryFn: ({ signal }) => statusApi.liveness(signal),
    retry: retryTransientFailure, retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 5000), refetchOnMount: "always", refetchOnWindowFocus: "always", refetchInterval: 15000,
  });
  const ready = useQuery({
    queryKey: ["foundation", "readiness"],
    queryFn: ({ signal }) => statusApi.readiness(signal),
    retry: retryTransientFailure, retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 5000), refetchOnMount: "always", refetchOnWindowFocus: "always", refetchInterval: 15000,
  });
  const checking = live.isFetching || ready.isFetching;

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-800">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-5 py-5 sm:px-8">
          <PackageCheck aria-hidden="true" className="size-6 text-teal-300" />
          <span className="font-semibold tracking-tight">BrajMart Shipping</span>
          <Link to="/login" className="ml-auto text-sm font-semibold text-teal-200 hover:underline">Sign in</Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 py-14 sm:px-8 sm:py-20">
        <section aria-labelledby="status-heading" className="max-w-2xl">
          <h1 id="status-heading" className="text-4xl font-semibold tracking-tight sm:text-5xl">Service status</h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-slate-300">
            Check whether this frontend can reach the shipping API and its database.
          </p>
          <ul className="mt-8 divide-y divide-slate-700/70 rounded-xl border border-slate-700/80 bg-slate-900/70">
            <StatusRow icon={Activity} title="Shipping API" availableText="Online" unavailableText="Unavailable"
              pending={live.isPending || live.isFetching} error={live.error} />
            <StatusRow icon={Database} title="Database readiness" availableText="Ready" unavailableText="Unavailable"
              pending={ready.isPending || ready.isFetching} error={ready.error} />
          </ul>
          <Button type="button" variant="outline" className="mt-5" disabled={checking} onClick={() => {
            void live.refetch();
            void ready.refetch();
          }}>
            <RefreshCw aria-hidden="true" className={checking ? "motion-safe:animate-spin" : undefined} />
            {checking ? "Checking" : "Check again"}
          </Button>
        </section>
      </main>
    </div>
  );
}
