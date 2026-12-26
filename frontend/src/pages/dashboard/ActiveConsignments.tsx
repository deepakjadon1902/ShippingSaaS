import { useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import { ArrowUpRight, Package } from "lucide-react";
import { Link } from "react-router";
import { shipmentsApi } from "@/services/shipments-api";
import { statusLabels } from "@/domain/shipment-status";
import { PortalFailure } from "../portal/PortalShell";
import { timestampText } from "./metrics";

type ShipmentPage = Awaited<ReturnType<typeof shipmentsApi.list>>;

export function ActiveConsignments({ tenant, from, to, refreshNonce = 0 }: { tenant: string; from: string; to: string; refreshNonce?: number }) {
  const query = useInfiniteQuery<ShipmentPage, Error, InfiniteData<ShipmentPage>, readonly unknown[], string | undefined>({
    queryKey: ["businesses", tenant, "dashboard", "active-consignments", from, to, refreshNonce],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    queryFn: ({ signal, pageParam }) => shipmentsApi.list(tenant, signal, pageParam, { from, to, state: "BOOKED" }),
  });
  if (query.error) return <section className="portal-card dashboard-panel"><PortalFailure error={query.error} retry={() => { void query.refetch(); }} /></section>;
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  return <section className="portal-card dashboard-panel dashboard-consignments">
    <div className="dashboard-section-head"><div><h2>Active consignment operations</h2>
      <p className="dashboard-note">Tenant-scoped shipments with live courier status for the selected window.</p></div>
      <Link className="shipping-button secondary" to="/app/shipments">View all shipments <ArrowUpRight size={14} aria-hidden /></Link></div>
    {query.isPending ? <div className="dashboard-skeleton" role="status" aria-label="Loading active consignments"><span /><span /><span /></div> : rows.length ? <>
      <div className="portal-table-wrap" tabIndex={0} role="region" aria-label="Active consignment operations table">
        <table className="portal-table"><thead><tr><th scope="col">Order reference</th><th scope="col">AWB &amp; courier</th>
          <th scope="col">Status</th><th scope="col">Booked</th><th scope="col">Shipment</th></tr></thead>
          <tbody>{rows.slice(0, 10).map((row) => <tr key={row.id}><th scope="row"><Link className="dashboard-feed-link" to={`/app/shipments/${row.id}`}>{row.order.merchantNumber}<ArrowUpRight size={13} aria-hidden /></Link></th>
            <td><strong>{row.awb}</strong><small>{row.provider.name}</small></td><td><span className="shipping-tag">{statusLabels[row.status]}</span></td>
            <td>{timestampText(new Date(row.bookedAt))}</td><td><Package size={15} aria-hidden /> {row.state === "BOOKED" ? "Active" : "Cancelled"}</td></tr>)}</tbody>
        </table>
      </div>
      {rows.length > 10 && <p className="dashboard-note">Showing 10 of {rows.length} loaded shipments. Open all shipments for the full list.</p>}
      {query.hasNextPage && <button className="shipping-button secondary" type="button" disabled={query.isFetchingNextPage} onClick={() => { void query.fetchNextPage(); }}>
        {query.isFetchingNextPage ? "Loading…" : "Load more shipments"}</button>}
    </> : <p className="dashboard-note">No active shipments in this period.</p>}
  </section>;
}
