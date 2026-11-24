import { useInfiniteQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { billingApi, type BillingSummary } from "@/services/billing-api";
import { Card, date, Failure, Loading, More } from "../onboarding/common";

export const label = (state: string) => state.toLowerCase().replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
export const money = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(amount / 100);

export function BillingRecords<Row extends { id: string }>({ title, queryKey, load, render }: {
  title: string; queryKey: ReadonlyArray<unknown>;
  load: (signal: AbortSignal, cursor?: string) => Promise<{ items: Row[]; nextCursor: string | null }>;
  render: (row: Row) => ReactNode;
}) {
  const query = useInfiniteQuery({ queryKey, gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => load(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined });
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  return <Card title={title}>
    {query.error ? <Failure failure={query.error} retry={() => { void query.refetch(); }} /> : query.isPending ?
      <Loading text="Loading records…" /> : rows.length ? <ul className="onboarding-list">{rows.map((row) => <li key={row.id}>{render(row)}</li>)}</ul>
      : <p>No records to display.</p>}
    <More hasNextPage={query.hasNextPage} fetching={query.isFetchingNextPage} load={() => { void query.fetchNextPage(); }} />
  </Card>;
}

export function SubscriptionDetails({ detail }: { detail: BillingSummary }) {
  const { subscription, current } = detail;
  const status = subscription?.state;
  return <Card title="Current subscription">
    <dl className="onboarding-facts">
      <div><dt>Status</dt><dd><span className="shipping-tag">{status ? label(status) : "Awaiting first payment"}</span></dd></div>
      <div><dt>Plan</dt><dd>{current?.planName ?? "Unpaid"}</dd></div>
      {current && <div><dt>Paid term</dt><dd>{money(current.amount)} · {label(current.interval)}</dd></div>}
      {subscription?.periodStart && <div><dt>Period starts</dt><dd>{date(subscription.periodStart)}</dd></div>}
      {subscription?.periodEnd && <div><dt>{subscription.cancelAtEnd ? "Scheduled end" : "Next renewal date"}</dt><dd>{date(subscription.periodEnd)}</dd></div>}
      {status === "GRACE_PERIOD" && subscription?.graceUntil && <div><dt>Grace period ends</dt><dd>{date(subscription.graceUntil)}</dd></div>}
      {current && <div><dt>Courier slots</dt><dd>{current.serviceLimit}</dd></div>}
    </dl>
    {!!current?.features.length && <ul>{current.features.map((feature, index) => <li key={`${index}-${feature}`}>{feature}</li>)}</ul>}
  </Card>;
}

export function InvoiceHistory({ id, admin = false }: { id: string; admin?: boolean }) {
  return <BillingRecords title="Invoice history" queryKey={[admin ? "platform" : "businesses", "billing", id, "invoices"]}
    load={(signal, cursor) => (admin ? billingApi.adminInvoices : billingApi.invoices)(id, signal, cursor)}
    render={(row) => <><strong>{row.number}</strong><span>{date(row.periodStart)} to {date(row.periodEnd)}</span>
      <span>{money(row.checkout.amount)} · {label(row.state)}</span>
      {row.checkout.taxAmount !== null && <span>Tax included {money(row.checkout.taxAmount)}</span>}
      {!admin && <a className="onboarding-link" href={billingApi.downloadUrl(id, row.id)}>Download invoice record</a>}</>} />;
}

export function SubscriptionHistory({ id, admin = false }: { id: string; admin?: boolean }) {
  return <BillingRecords title="Subscription history" queryKey={[admin ? "platform" : "businesses", "billing", id, "history"]}
    load={(signal, cursor) => (admin ? billingApi.adminHistory : billingApi.history)(id, signal, cursor)}
    render={(row) => <><strong>{label(row.action.replace(/^BILLING_/, ""))}</strong><span>{date(row.createdAt)}</span>
      {(row.detail?.to || row.detail?.state) && <span>{label(row.detail.to ?? row.detail.state ?? "")}</span>}</>} />;
}
