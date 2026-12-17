import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Card, date, Failure, Loading, More } from "../onboarding/common";
import { financialApi, type FinancialSettlement } from "../../services/financial-api";

const rupees = (value: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));

function Metric({ label, value, tone }: { label: string; value: string; tone?: "warn" | "good" }) {
  return <div className={`portal-metric ${tone ?? ""}`}><span>{label}</span><strong>{rupees(value)}</strong></div>;
}

function SettlementRow({ row }: { row: FinancialSettlement }) {
  return <li><strong>{row.awb ?? "Shipment reference unavailable"}</strong><span>{row.providerName ?? "Courier"} · {row.merchantNumber ?? row.orderId}</span>
    <span>Expected {rupees(row.expectedAmount)} · Received {rupees(row.receivedAmount)}</span>
    <span className="shipping-tag">{row.status.replaceAll("_", " ")}</span>
    {row.discrepancyAmount !== "0.00" && <span>Outstanding {rupees(row.discrepancyAmount)}</span>}
    {row.lastReconciledAt && <small>Reconciled {date(row.lastReconciledAt)}</small>}</li>;
}

export function FinancialWorkspace({ tenant }: { tenant: string }) {
  const summary = useQuery({ queryKey: ["financial", tenant, "summary"], queryFn: ({ signal }) => financialApi.summary(tenant, signal), gcTime: 0 });
  const settlements = useInfiniteQuery({ queryKey: ["financial", tenant, "settlements"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => financialApi.settlements(tenant, signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const exceptions = useInfiniteQuery({ queryKey: ["financial", tenant, "exceptions"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => financialApi.exceptions(tenant, signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  if (summary.error) return <Failure failure={summary.error} retry={() => { void summary.refetch(); }} />;
  if (summary.isPending) return <Loading text="Loading financial workspace…" />;
  const rows = settlements.data?.pages.flatMap((page) => page.items) ?? [];
  const open = exceptions.data?.pages.flatMap((page) => page.items).filter((row) => row.state === "OPEN") ?? [];
  return <div className="onboarding-space">
    <section className="portal-card"><div className="portal-card-heading"><div><p className="eyebrow">COD operations</p><h2>Financial workspace</h2></div>
      <a className="shipping-button secondary" href={financialApi.statementUrl(tenant)}>Download statement</a></div>
      <p className="muted-copy">Amounts are based on persisted shipment and remittance evidence. Delivery status alone does not mark COD as received.</p>
      <div className="portal-metrics"><Metric label="COD expected" value={summary.data.expected} /><Metric label="Reported by courier" value={summary.data.reported} /><Metric label="Verified received" value={summary.data.received} tone="good" /><Metric label="Outstanding" value={summary.data.discrepancy} tone={summary.data.discrepancy !== "0.00" ? "warn" : "good"} /></div>
      <div className="onboarding-facts"><div><dt>Courier deductions</dt><dd>{rupees(summary.data.deductions)}</dd></div><div><dt>Open exceptions</dt><dd>{summary.data.openExceptions}</dd></div><div><dt>Unmatched remittances</dt><dd>{summary.data.unmatchedRemittances}</dd></div></div>
    </section>
    <Card title="Shipment settlement history">
      {settlements.error ? <Failure failure={settlements.error} retry={() => { void settlements.refetch(); }} /> : settlements.isPending ? <Loading text="Loading settlements…" /> : rows.length ? <ul className="onboarding-list">{rows.map((row) => <SettlementRow key={row.id} row={row} />)}</ul> : <p>No COD settlement records are available.</p>}
      <More hasNextPage={settlements.hasNextPage} fetching={settlements.isFetchingNextPage} load={() => { void settlements.fetchNextPage(); }} />
    </Card>
    <Card title="Reconciliation exceptions">
      {exceptions.error ? <Failure failure={exceptions.error} retry={() => { void exceptions.refetch(); }} /> : exceptions.isPending ? <Loading text="Loading exceptions…" /> : open.length ? <ul className="onboarding-list">{open.map((row) => <li key={row.id}><strong>{row.kind.replaceAll("_", " ")}</strong><span>{row.awb ?? "No AWB"} · {row.reason}</span><small>{date(row.createdAt)}</small></li>)}</ul> : <p>No open reconciliation exceptions.</p>}
      <More hasNextPage={exceptions.hasNextPage} fetching={exceptions.isFetchingNextPage} load={() => { void exceptions.fetchNextPage(); }} />
    </Card>
  </div>;
}
