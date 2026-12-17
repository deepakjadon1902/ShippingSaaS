import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ordersApi, orderState, type Change, type Order, type OrderState, type OrderSummary } from "@/services/orders-api";
import type { TenantContext } from "@/services/tenant-api";
import { statusLabels } from "@/domain/shipment-status";
import { errorMessage } from "../auth/forms";
import { Card, date, Failure, Loading, More } from "../onboarding/common";
import { AccessDenied } from "../portal/guards";
import { OrderForm } from "./OrderForm";
import { DownloadWorkbook } from "./DownloadWorkbook";

const states: Record<OrderState, string> = { DRAFT: "Draft", CONFIRMED: "Confirmed", READY_TO_SHIP: "Ready to ship", CANCELLED: "Cancelled" };
const money = (value: string | null) => value === null ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));
const tenantKey = (tenant: string) => ["businesses", "orders", tenant] as const;
const href = (id: string) => `/app/orders/${id}`;
type OrderAction = Change["to"] | "DRAFT";

function ActionConfirm({ title, reasonRequired, pending, error, act, close }: { title: string; reasonRequired: boolean;
  pending: boolean; error: Error | null; act: (reason: string) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const shown = dialog.current;
    shown?.showModal();
    return () => shown?.close();
  }, []);
  return <dialog ref={dialog} className="portal-card order-dialog" aria-labelledby={heading} onCancel={(event) => {
    event.preventDefault(); if (!pending) close();
  }}><h2 id={heading}>{title}</h2><form className="onboarding-form" onSubmit={(event) => {
    event.preventDefault(); act(String(new FormData(event.currentTarget).get("reason") ?? "").trim());
  }}>
    {reasonRequired && <label>Cancellation reason<textarea name="reason" required minLength={3} maxLength={300} rows={3} /></label>}
    {error && <p role="alert" className="portal-error">{errorMessage(error)}</p>}
    <div className="onboarding-controls"><button className="shipping-button" disabled={pending}>{pending ? "Saving…" : "Apply change"}</button>
      <button type="button" className="shipping-button secondary" disabled={pending} onClick={close}>Go back</button></div>
  </form></dialog>;
}

export function OrderDirectory({ context }: { context: TenantContext }) {
  const [search, setSearch] = useSearchParams();
  const [phrase, setPhrase] = useState("");
  const filters: Record<string, string> = phrase ? { q: phrase } : {};
  for (const field of ["state", "paymentMode", "from", "to", "zone", "awaitingShipment"]) {
    const value = search.get(field);
    if (value) filters[field] = value;
  }
  return <FilteredOrders key={JSON.stringify(filters)} context={context} filters={filters} apply={({ q, ...values }) => {
    setPhrase(q ?? "");
    setSearch(values);
  }} />;
}

function FilteredOrders({ context, filters, apply }: { context: TenantContext; filters: Record<string, string>;
  apply: (values: Record<string, string>) => void }) {
  const tenant = context.tenant.id;
  const cache = useQueryClient();
  const [selection, setSelection] = useState<Record<string, OrderSummary>>({});
  const [action, setAction] = useState<Change["to"]>();
  const [message, setMessage] = useState("");
  const command = useRef<{ payload: string; key: string }>(null);
  const selected = Object.values(selection);
  const list = useInfiniteQuery({ queryKey: [...tenantKey(tenant), "list", filters], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => ordersApi.list(tenant, signal, pageParam, filters), getNextPageParam: (result) => result.nextCursor ?? undefined });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const change = useMutation({ mutationFn: (reason: string) => {
    const state: Change = action === "CANCELLED" ? { to: action, reason } : { to: action ?? "CONFIRMED" };
    const ids = selected.map(({ id, revision }) => ({ id, revision }));
    const payload = JSON.stringify([ids, state]);
    if (command.current?.payload !== payload) command.current = { payload, key: crypto.randomUUID() };
    return ordersApi.bulk(tenant, ids, state, command.current.key);
  }, onSuccess: async () => {
    setSelection({}); setAction(undefined); setMessage("Selected orders updated.");
    await cache.invalidateQueries({ queryKey: tenantKey(tenant) });
  } });
  const canEdit = context.permissions.includes("orders.update");
  const canCancel = context.permissions.includes("orders.delete");
  const canBulk = canEdit || canCancel;

  return <div className="onboarding-space">
    <div className="onboarding-controls">
      {context.permissions.includes("orders.create") && <Link className="shipping-button" to="/app/orders/new">Create order</Link>}
      {context.permissions.includes("orders.export") && <DownloadWorkbook filename="orders.xlsx" text="Export filtered orders" load={() => ordersApi.export(tenant, filters)} />}
    </div>
    <form className="portal-card onboarding-filter" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      apply(Object.fromEntries([...data.entries()].map(([key, value]) => [key, String(value).trim()]).filter((entry) => entry[1])));
    }}>
      <label>Search orders<input type="search" name="q" defaultValue={filters.q} maxLength={100} placeholder="Order number, customer or phone" /></label>
      <label>Order status<select name="state" defaultValue={filters.state ?? ""}><option value="">All statuses</option>{orderState.options.map((state) => <option key={state} value={state}>{states[state]}</option>)}</select></label>
      <label>Payment mode<select name="paymentMode" defaultValue={filters.paymentMode ?? ""}><option value="">All payment modes</option><option value="PREPAID">Prepaid</option><option value="COD">COD</option></select></label>
      <label>Created from ({filters.zone === "Asia/Kolkata" ? "IST" : "UTC"})<input type="date" name="from" defaultValue={filters.from} /></label>
      <label>Created through ({filters.zone === "Asia/Kolkata" ? "IST" : "UTC"})<input type="date" name="to" defaultValue={filters.to} /></label>
      {filters.zone === "Asia/Kolkata" && <input type="hidden" name="zone" value={filters.zone} />}
      {filters.awaitingShipment && <input type="hidden" name="awaitingShipment" value="true" />}
      <button className="shipping-button">Apply filters</button>
      {(filters.from || filters.to || filters.awaitingShipment || filters.state || filters.q || filters.paymentMode) &&
        <button className="shipping-button secondary" type="button" onClick={() => apply({})}>Clear filters</button>}
    </form>
    {filters.awaitingShipment === "true" && <p className="onboarding-note">Showing confirmed or ready orders without a shipment or a booking in progress.</p>}
    {message && <p role="status">{message}</p>}
    {!!selected.length && <div className="portal-card onboarding-controls"><strong>{selected.length} selected</strong>
      {canEdit && selected.every((row) => row.state === "DRAFT") && <button className="shipping-button secondary" onClick={() => { change.reset(); setAction("CONFIRMED"); }}>Confirm selected</button>}
      {canEdit && selected.every((row) => row.state === "CONFIRMED") && <button className="shipping-button secondary" onClick={() => { change.reset(); setAction("READY_TO_SHIP"); }}>Mark selected ready</button>}
      {canCancel && selected.every((row) => row.state !== "CANCELLED") && <button className="shipping-button secondary" onClick={() => { change.reset(); setAction("CANCELLED"); }}>Cancel selected</button>}
      <button className="shipping-button secondary" onClick={() => { setSelection({}); setAction(undefined); }}>Clear selection</button>
    </div>}
    {action && selected.length > 0 && <ActionConfirm title={`${states[action]} · ${selected.length} orders`} reasonRequired={action === "CANCELLED"}
      pending={change.isPending} error={change.error} act={change.mutate} close={() => setAction(undefined)} />}
    {list.error ? <Failure failure={list.error} retry={() => { void list.refetch(); }} /> : list.isPending ? <Loading text="Loading orders…" /> :
      <section className="portal-card">{rows.length ? <div className="portal-table-wrap"><table className="portal-table">
        <caption className="sr-only">Business orders</caption><thead><tr>{canBulk && <th scope="col">Select</th>}<th scope="col">Order</th><th scope="col">Customer</th>
          <th scope="col">Status</th><th scope="col">Payment</th><th scope="col">Total</th><th scope="col">Created</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          {canBulk && <td><input type="checkbox" aria-label={`Select ${row.merchantNumber}`} checked={Boolean(selection[row.id])}
            disabled={Boolean(action) || (!selection[row.id] && selected.length >= 25)} onChange={(event) => {
              const copy = { ...selection };
              if (event.target.checked) copy[row.id] = row; else delete copy[row.id];
              setSelection(copy);
            }} /></td>}
          <th scope="row"><Link className="onboarding-link" to={href(row.id)}>{row.merchantNumber}</Link></th>
          <td>{row.customerName}<br /><span className="order-secondary">{row.customerPhone}</span></td><td><span className="shipping-tag">{states[row.state]}</span></td>
          <td>{row.paymentMode === "COD" ? "COD" : "Prepaid"}</td><td>{money(row.total)}</td><td>{date(row.createdAt)}</td>
        </tr>)}</tbody>
      </table></div> : <p>No orders match these filters.</p>}
      <More hasNextPage={list.hasNextPage} fetching={list.isFetchingNextPage} load={() => { void list.fetchNextPage(); }} /></section>}
  </div>;
}

function Details({ row }: { row: Order }) {
  const entries = (pairs: [string, string | number | null][]) => <dl className="onboarding-facts">{pairs.filter(([, value]) => value !== null && value !== "")
    .map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
  return <>
    <Card title={`Order ${row.merchantNumber}`}>
      {entries([["Status", states[row.state]], ["Source", row.source === "EXCEL" ? "Excel import" : row.source.toLowerCase()], ["External reference", row.externalReference], ["Created", date(row.createdAt)], ["Cancellation reason", row.cancellationReason]])}
    </Card>
    <Card title="Customer and delivery address">
      {entries([["Customer", row.customerName], ["Customer phone", row.customerPhone], ["Customer email", row.customerEmail],
        ["Recipient", row.recipientName ?? row.customerName], ["Recipient phone", row.recipientPhone ?? row.customerPhone],
        ["Address line 1", row.address1], ["Address line 2", row.address2], ["Landmark", row.landmark], ["City", row.city], ["Region", row.region],
        ["Postal code", row.postalCode], ["Country", row.country], ["Address notes", row.addressNotes]])}
    </Card>
    <Card title="Items"><ul className="onboarding-list">{row.items.map((item) => <li key={item.line}><strong>{item.productName}</strong>
      <span>{item.quantity} × {money(item.unitPrice)}</span><span>{money(item.total)}</span>{item.sku && <span>SKU {item.sku}</span>}
      {item.hsn && <span>HSN {item.hsn}</span>}{item.metadata && <span>{item.metadata}</span>}</li>)}</ul></Card>
    <Card title="Payment and package">
      {entries([["Payment", row.paymentMode === "COD" ? "Cash on delivery" : "Prepaid"], ["Subtotal", money(row.subtotal)], ["Shipping", money(row.shipping)],
        ["Discount", money(row.discount)], ["Tax", money(row.tax)], ["Total", money(row.total)], ["COD amount", money(row.codAmount)], ["Packages", row.packageCount],
        ["Weight (kg)", row.weightKg], ["Length (cm)", row.lengthCm], ["Width (cm)", row.widthCm], ["Height (cm)", row.heightCm], ["Handling notes", row.handlingNotes]])}
    </Card>
  </>;
}

function OrderHistory({ tenant, order }: { tenant: string; order: string }) {
  const history = useInfiniteQuery({ queryKey: [...tenantKey(tenant), order, "history"], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => ordersApi.history(tenant, order, signal, pageParam), getNextPageParam: (result) => result.nextCursor ?? undefined });
  return <Card title="Order history">{history.error ? <Failure failure={history.error} /> : history.isPending ? <Loading text="Loading order history…" /> :
    <ul className="onboarding-list">{history.data.pages.flatMap((page) => page.items).map((entry) => <li key={entry.revision}>
      <strong>{entry.action === "ORDER_STATE_CHANGED" ? states[entry.to] : entry.action.replace(/^ORDER_/, "").toLowerCase().replaceAll("_", " ")}</strong>
      <span>{entry.actor?.name ?? "Former member"}</span><span>{date(entry.createdAt)}</span></li>)}</ul>}
    <More hasNextPage={history.hasNextPage} fetching={history.isFetchingNextPage} load={() => { void history.fetchNextPage(); }} />
  </Card>;
}

export function OrderScreen({ context, mode }: { context: TenantContext; mode: "new" | "view" | "edit" }) {
  const { orderId = "" } = useParams();
  const tenant = context.tenant.id;
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [action, setAction] = useState<{ to: OrderAction; revision: number }>();
  const [copy, setCopy] = useState(false);
  const [notice, setNotice] = useState("");
  const command = useRef<{ payload: string; key: string }>(null);
  const query = useQuery({ queryKey: [...tenantKey(tenant), orderId], queryFn: ({ signal }) => ordersApi.detail(tenant, orderId, signal), enabled: mode !== "new", gcTime: 0 });
  const refresh = () => cache.invalidateQueries({ queryKey: tenantKey(tenant) });
  function keyFor(input: unknown) {
    const payload = JSON.stringify(input);
    if (command.current?.payload !== payload) command.current = { payload, key: crypto.randomUUID() };
    return command.current.key;
  }
  const transition = useMutation({ mutationFn: (reason: string) => {
    if (!action) throw new Error("Choose an order action.");
    if (action.to === "DRAFT") return ordersApi.reopen(tenant, orderId, action.revision, keyFor(["reopen", orderId, action.revision]));
    const state: Change = action.to === "CANCELLED" ? { to: action.to, reason } : { to: action.to };
    return ordersApi.change(tenant, orderId, action.revision, state, keyFor([orderId, action.revision, state]));
  }, onSuccess: async () => {
    const reopened = action?.to === "DRAFT";
    setAction(undefined); setNotice(reopened ? "Order reopened for editing." : "Order status updated.");
    await refresh();
    if (reopened) void navigate(`${href(orderId)}/edit`);
  } });
  const duplicate = useMutation({ mutationFn: (merchant: string) => ordersApi.duplicate(tenant, orderId, merchant, keyFor(["duplicate", orderId, merchant])),
    onSuccess: async (entry) => { await refresh(); void navigate(href(entry.id)); setCopy(false); } });
  const back = <Link to="/app/orders" className="onboarding-link">Back to orders</Link>;
  const canCreate = context.permissions.includes("orders.create");
  if (mode === "new") return canCreate ? <div className="onboarding-space">{back}<OrderForm save={async (input, key) => {
    const result = await ordersApi.create(tenant, input, key);
    await refresh(); void navigate(href(result.id));
  }} /></div> : <AccessDenied back="/app/orders" />;
  if (query.error) return <Failure failure={query.error} />;
  if (query.isPending) return <Loading text="Loading order…" />;
  const row = query.data;
  const canUpdate = context.permissions.includes("orders.update");
  const selectAction = (to: OrderAction) => { transition.reset(); setAction({ to, revision: row.revision }); };
  if (mode === "edit") return canUpdate && row.state === "DRAFT" ? <div className="onboarding-space"><Link className="onboarding-link" to={href(row.id)}>Back to order</Link>
    <OrderForm current={row} key={row.id} save={async (input, key, revision) => {
      if (revision === undefined) throw new Error("Reload the order before editing it.");
      await ordersApi.edit(tenant, row.id, revision, input, key); await refresh(); void navigate(href(row.id));
    }} />
  </div> : <AccessDenied back={href(row.id)} />;

  const { shipments, booking, canReopen } = row.fulfillment;
  const busy = shipments.some((shipment) => shipment.active) || !!booking?.active;
  const preparing = row.state === "CONFIRMED" || row.state === "READY_TO_SHIP";
  const packageReady = row.country === "IN" && /^[1-9]\d{5}$/.test(row.postalCode) && !!(row.weightKg && row.lengthCm && row.widthCm && row.heightCm);
  return <div className="onboarding-space">{back}
    {notice && <p role="status">{notice}</p>}
    <div className="onboarding-controls">
      {row.state === "DRAFT" && canUpdate && <Link className="shipping-button secondary" to={`${href(row.id)}/edit`}>Edit draft</Link>}
      {row.state === "DRAFT" && canUpdate && <button className="shipping-button" onClick={() => selectAction("CONFIRMED")}>Confirm order</button>}
      {row.state === "CONFIRMED" && canUpdate && !busy && <button className="shipping-button" onClick={() => selectAction("READY_TO_SHIP")}>Mark ready to ship</button>}
      {canCreate && <button className="shipping-button secondary" onClick={() => { duplicate.reset(); setCopy(!copy); }}>Duplicate order</button>}
      {row.state !== "CANCELLED" && !busy && context.permissions.includes("orders.delete") &&
        <button className="shipping-button secondary" onClick={() => selectAction("CANCELLED")}>Cancel order</button>}
    </div>
    {action && <ActionConfirm title={action.to === "DRAFT" ? "Reopen this order as a draft" : action.to === "CANCELLED" ? "Cancel this order" :
      action.to === "CONFIRMED" ? "Confirm this order" : "Mark this order ready"}
      reasonRequired={action.to === "CANCELLED"} act={transition.mutate} close={() => setAction(undefined)} pending={transition.isPending} error={transition.error} />}
    {copy && <Card title="Duplicate as a new draft"><form className="onboarding-form" onSubmit={(event) => {
      event.preventDefault(); duplicate.mutate(String(new FormData(event.currentTarget).get("number")));
    }}><label>New merchant order number<input required name="number" maxLength={64} /></label>
      {duplicate.error && <p role="alert" className="portal-error">{errorMessage(duplicate.error)}</p>}
      <button className="shipping-button" disabled={duplicate.isPending}>Create independent draft</button></form></Card>}
    <Details row={row} />
    {(preparing || shipments.length > 0 || booking) && <Card title="Fulfillment">
      {booking && <Link className="onboarding-link" to={`/app/shipment-activity/${booking.id}`}>
        {booking.active ? "View booking in progress" : "View latest booking attempt"}</Link>}
      {booking && <Link className="onboarding-link" to={`/app/shipment-activity?orderId=${row.id}`}>View booking history</Link>}
      {shipments.length > 0 && <ul className="onboarding-list">{shipments.map((shipment) => <li key={shipment.id}>
        <Link className="onboarding-link" to={`/app/shipments/${shipment.id}`}>Shipment {shipment.awb}</Link>
        <span>{shipment.provider} · {statusLabels[shipment.status]}</span></li>)}</ul>}
      {preparing && !busy && <>
        {packageReady ? context.permissions.includes("shipments.book") && <Link className="shipping-button" to={`/app/create-shipment/${row.id}`}>Choose courier service</Link>
          : <p>Provide package weight, all three dimensions and a domestic PIN before requesting a courier.</p>}
        {canUpdate && canReopen && <button className="shipping-button secondary" onClick={() => selectAction("DRAFT")}>Reopen as draft</button>}
      </>}
      {booking?.active && <p>Resolve the existing booking before submitting another request or cancelling this order.</p>}
    </Card>}
    <OrderHistory tenant={tenant} order={row.id} />
  </div>;
}
