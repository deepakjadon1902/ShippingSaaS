import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Card, date, Failure, Loading, More } from "../onboarding/common";
import { financialApi } from "../../services/financial-api";

const rupees = (value: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));

export function AdminFinancial() {
  const summary = useQuery({ queryKey: ["platform", "financial", "summary"], queryFn: ({ signal }) => financialApi.adminSummary(signal), gcTime: 0 });
  const remittances = useInfiniteQuery({ queryKey: ["platform", "financial", "remittances"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => financialApi.adminRemittances(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const exceptions = useInfiniteQuery({ queryKey: ["platform", "financial", "exceptions"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => financialApi.adminExceptions(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const imports = useInfiniteQuery({ queryKey: ["platform", "financial", "imports"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => financialApi.adminImports(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  if (summary.error) return <Failure failure={summary.error} retry={() => { void summary.refetch(); }} />;
  if (summary.isPending) return <Loading text="Loading platform financial oversight…" />;
  const remittanceRows = remittances.data?.pages.flatMap((page) => page.items) ?? [];
  const exceptionRows = exceptions.data?.pages.flatMap((page) => page.items) ?? [];
  const importRows = imports.data?.pages.flatMap((page) => page.items) ?? [];
  return <div className="onboarding-space">
    <section className="portal-card"><p className="eyebrow">Platform financial oversight</p><h2>COD reconciliation overview</h2>
      <p className="muted-copy">This workspace shows reported and verified evidence across businesses. It does not represent a provider remittance as settled until an authorized reviewer verifies it.</p>
      <div className="portal-metrics"><div className="portal-metric"><span>COD expected</span><strong>{rupees(summary.data.expected)}</strong></div><div className="portal-metric"><span>Reported</span><strong>{rupees(summary.data.reported)}</strong></div><div className="portal-metric good"><span>Verified received</span><strong>{rupees(summary.data.received)}</strong></div><div className="portal-metric warn"><span>Open exceptions</span><strong>{summary.data.openExceptions}</strong></div></div>
    </section>
    <Card title="Courier remittance records">
      {remittances.error ? <Failure failure={remittances.error} retry={() => { void remittances.refetch(); }} /> : remittances.isPending ? <Loading text="Loading remittances…" /> : remittanceRows.length ? <ul className="onboarding-list">{remittanceRows.map((row) => <li key={row.id}><strong>{row.awb}</strong><span>{row.tenantName ?? row.tenantId} · {row.providerName ?? "Courier"}</span><span>{rupees(row.grossAmount)} less {rupees(row.deductionAmount)} · {row.verification}</span><small>{row.source} · {date(row.reportedAt)}</small></li>)}</ul> : <p>No remittance records are available.</p>}
      <More hasNextPage={remittances.hasNextPage} fetching={remittances.isFetchingNextPage} load={() => { void remittances.fetchNextPage(); }} />
    </Card>
    <Card title="Financial exceptions">
      {exceptions.error ? <Failure failure={exceptions.error} retry={() => { void exceptions.refetch(); }} /> : exceptions.isPending ? <Loading text="Loading exceptions…" /> : exceptionRows.length ? <ul className="onboarding-list">{exceptionRows.map((row) => <li key={row.id}><strong>{row.kind.replaceAll("_", " ")}</strong><span>{row.tenantName ?? row.tenantId} · {row.awb ?? "No AWB"}</span><span>{row.reason}</span><small>{row.state} · {date(row.createdAt)}</small></li>)}</ul> : <p>No financial exceptions are available.</p>}
      <More hasNextPage={exceptions.hasNextPage} fetching={exceptions.isFetchingNextPage} load={() => { void exceptions.fetchNextPage(); }} />
    </Card>
    <Card title="Statement import history">
      {imports.error ? <Failure failure={imports.error} retry={() => { void imports.refetch(); }} /> : imports.isPending ? <Loading text="Loading imports…" /> : importRows.length ? <ul className="onboarding-list">{importRows.map((row) => <li key={row.id}><strong>{row.filename}</strong><span>{row.rowCount} rows · {row.importedRows} processed · {row.state}</span><small>{date(row.createdAt)}</small></li>)}</ul> : <p>No statement imports are available.</p>}
      <More hasNextPage={imports.hasNextPage} fetching={imports.isFetchingNextPage} load={() => { void imports.fetchNextPage(); }} />
    </Card>
  </div>;
}
