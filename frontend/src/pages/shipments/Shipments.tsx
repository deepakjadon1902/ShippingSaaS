import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { cancellationReason, operationState, shipmentsApi, type Kind, type Shipment } from "@/services/shipments-api";
import { statusLabels, shipmentStatuses } from "@/domain/shipment-status";
import type { TenantContext } from "@/services/tenant-api";
import { errorMessage } from "../auth/forms";
import { BillingRecords, label } from "../billing/Records";
import { Card, date, Failure, Loading } from "../onboarding/common";
import { operationPath, shippingKey } from "./ShipmentBooking";

export function ShipmentList({ tenant }: { tenant: string }) {
  const [search, setSearch] = useSearchParams();
  const from = search.get("from") || undefined;
  const to = search.get("to") || undefined;
  const state = search.get("state") || undefined;
  const status = search.get("status") || undefined;
  const providerId = search.get("providerId") || undefined;
  const queryText = search.get("q") || undefined;
  const [draftQuery, setDraftQuery] = useState(queryText ?? "");
  const providers = useQuery({
    queryKey: [...shippingKey(tenant), "providers"],
    queryFn: ({ signal }) => shipmentsApi.providers(tenant, signal),
    staleTime: 60_000,
    retry: false,
  });
  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams(search);
    const value = draftQuery.trim();
    if (value) next.set("q", value); else next.delete("q");
    setSearch(next);
  }
  function clearFilters() {
    setDraftQuery("");
    setSearch({});
  }
  return <div className="onboarding-space">
    {(from || to || state || status || providerId || queryText) && <p className="onboarding-note">{state === "CANCELLED" ? "Cancelled shipments" : "Shipment bookings"}
      {from || to ? ` · ${from ?? "Earlier"} to ${to ?? "Latest"} (IST)` : ""} · <Link className="onboarding-link" to="/app/shipments">Clear filters</Link></p>}
    <form className="onboarding-filter" onSubmit={applyFilters} aria-label="Shipment filters">
      <label className="onboarding-form">Search shipments<input type="search" value={draftQuery} maxLength={120}
        placeholder="AWB, customer, phone, or order reference" onChange={(event) => setDraftQuery(event.target.value)} /></label>
      <label className="onboarding-form">Courier<select value={providerId ?? ""} onChange={(event) => {
        const next = new URLSearchParams(search);
        if (event.target.value) next.set("providerId", event.target.value); else next.delete("providerId");
        setSearch(next);
      }}><option value="">All couriers</option>{providers.data?.items.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}</select></label>
      <label className="onboarding-form">Operational status<select value={status ?? ""} onChange={(event) => {
        const next = new URLSearchParams(search);
        next.delete("state");
        if (event.target.value) next.set("status", event.target.value); else next.delete("status");
        setSearch(next);
      }}><option value="">All statuses</option>{shipmentStatuses.options.map((value) =>
        <option key={value} value={value}>{statusLabels[value]}</option>)}</select></label>
      <div className="onboarding-controls"><button className="shipping-button" type="submit">Search</button>
        <button className="shipping-button secondary" type="button" onClick={clearFilters}>Clear</button></div>
    </form>
    <BillingRecords title="Shipment list" queryKey={[...shippingKey(tenant), "list", from, to, state, status, providerId, queryText]}
      load={(signal, cursor) => shipmentsApi.list(tenant, signal, cursor, { from, to, state, status, providerId, q: queryText })}
    render={(row) => <><Link className="onboarding-link" to={`/app/shipments/${row.id}`}>{row.order.merchantNumber}</Link>
      <span>{row.provider.name} · {statusLabels[row.status]} · {label(row.environment)}</span><span>AWB {row.awb}</span><span>{date(row.bookedAt)}</span></>} />
  </div>;
}

export function ShipmentActivity({ tenant, shipment }: { tenant: string; shipment?: string }) {
  const [search] = useSearchParams();
  const orderId = !shipment ? search.get("orderId") || undefined : undefined;
  const [kind, setKind] = useState<Kind | "">("");
  const [state, setState] = useState("");
  return <div className="onboarding-space">
    {orderId && <Link className="onboarding-link" to={`/app/orders/${encodeURIComponent(orderId)}`}>Back to order</Link>}
    <div className="onboarding-filter">
    <label className="onboarding-form">Operation type<select value={kind} onChange={(event) => setKind(event.target.value as Kind | "")}>
      <option value="">All operations</option><option value="BOOKING">Bookings</option><option value="PICKUP">Pickup requests</option>
      <option value="CANCELLATION">Cancellations</option></select></label>
    <label className="onboarding-form">Operation status<select value={state} onChange={(event) => setState(event.target.value)}>
      <option value="">All statuses</option>{operationState.options.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
    </div>
    <BillingRecords title={shipment || orderId ? "Courier activity" : "Booking and pickup history"} queryKey={[...shippingKey(tenant), "history", shipment, orderId, kind, state]}
      load={(signal, cursor) => shipmentsApi.operations(tenant, signal, cursor, { kind, state, ...(shipment && { shipmentId: shipment }), ...(orderId && { orderId }) })}
      render={(row) => <><Link className="onboarding-link" to={operationPath(row.id)}>{label(row.kind)} · {row.credential.assignment.provider.name}</Link>
        <span>{label(row.state)} {row.code && `· ${label(row.code)}`}</span><span>{date(row.createdAt)}</span>
        {row.providerRef && <span>Courier reference {row.providerRef}</span>}</>} />
  </div>;
}

function ShipmentActions({ context, row }: { context: TenantContext; row: Shipment }) {
  const id = context.tenant.id;
  const cache = useQueryClient();
  const navigate = useNavigate();
  const [current, setCurrent] = useState<"pickup" | "cancel">();
  const command = useRef<{ value: string; key: string }>(null);
  const canOperate = context.permissions.includes("shipments.update") || context.permissions.includes("shipments.cancel");
  const providers = useQuery({ queryKey: [...shippingKey(id), "provider-actions"],
    queryFn: ({ signal }) => shipmentsApi.providers(id, signal), gcTime: 0, enabled: row.beforePickup && !row.activeOperation && canOperate });
  const provider = providers.data?.items.find((item) => item.id === row.providerId);
  const allowsPickup = row.beforePickup && !row.activeOperation && !row.pickupConfirmed && provider?.capabilities.includes("PICKUP") && context.permissions.includes("shipments.update");
  const allowsCancellation = row.beforePickup && !row.activeOperation && provider?.capabilities.includes("CANCELLATION") && context.permissions.includes("shipments.cancel");
  const mutation = useMutation({ mutationFn: (input: FormData) => {
    const data = JSON.stringify([current, [...input]]);
    if (command.current?.value !== data) command.current = { value: data, key: crypto.randomUUID() };
    const key = command.current.key;
    if (current === "pickup") {
      const from = new Date(String(input.get("from"))).toISOString();
      const to = new Date(String(input.get("to"))).toISOString();
      return shipmentsApi.pickup(id, row.id, { from, to }, key);
    }
    return shipmentsApi.cancel(id, row.id, cancellationReason.parse(input.get("reason")), key);
  }, onSuccess: (operation) => {
    void cache.invalidateQueries({ queryKey: shippingKey(id) });
    void navigate(operationPath(operation.id));
  } });
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); mutation.mutate(new FormData(event.currentTarget));
  }
  if (row.state !== "BOOKED") return null;
  if (row.activeOperation) return <Card title="Pickup and cancellation"><p>Resolve the current courier request before making another.</p>
    <Link className="onboarding-link" to={operationPath(row.activeOperation.id)}>View {label(row.activeOperation.kind).toLowerCase()} request</Link></Card>;
  if (!row.beforePickup) return <Card title="Pickup and cancellation"><p>{statusLabels[row.status]} · Pickup and cancellation are available only before movement is recorded.</p></Card>;
  return <Card title="Pickup and cancellation">
    {providers.error && <Failure failure={providers.error} />}
    {row.pickupConfirmed && <p>Pickup request confirmed by the courier.</p>}
    {(!canOperate || !providers.isPending) && !allowsPickup && !allowsCancellation && <p>There are no available courier actions for this shipment.</p>}
    <div className="onboarding-controls">
      {allowsPickup && <button className="shipping-button secondary" disabled={mutation.isPending} onClick={() => { mutation.reset(); setCurrent("pickup"); }}>Request pickup</button>}
      {allowsCancellation && <button className="shipping-button secondary" disabled={mutation.isPending} onClick={() => { mutation.reset(); setCurrent("cancel"); }}>Cancel shipment</button>}
    </div>
    {((current === "pickup" && allowsPickup) || (current === "cancel" && allowsCancellation)) && <form className="onboarding-form" onSubmit={send} key={current}>
      {current === "pickup" ? <><label>Pickup from (local time)<input required name="from" type="datetime-local" /></label>
        <label>Pickup through (local time)<input required name="to" type="datetime-local" /></label></> :
        <label>Cancellation reason<select name="reason" required>{cancellationReason.options.map((reason) =>
          <option key={reason} value={reason}>{label(reason)}</option>)}</select></label>}
      {mutation.error && <p role="alert" className="portal-error">{errorMessage(mutation.error)}</p>}
      <div className="onboarding-controls"><button className="shipping-button" disabled={mutation.isPending}>
        {current === "pickup" ? "Confirm pickup request" : "Send cancellation request"}</button>
        <button className="shipping-button secondary" type="button" disabled={mutation.isPending} onClick={() => setCurrent(undefined)}>Go back</button></div>
    </form>}
  </Card>;
}

export function ShipmentDetail({ context }: { context: TenantContext }) {
  const { shipmentId = "" } = useParams();
  const tenant = context.tenant.id;
  const query = useQuery({ queryKey: [...shippingKey(tenant), "shipment", shipmentId], gcTime: 0,
    queryFn: ({ signal }) => shipmentsApi.detail(tenant, shipmentId, signal) });
  if (query.isPending) return <Loading text="Loading shipment…" />;
  if (query.error) return <Failure failure={query.error} />;
  const row = query.data;
  return <div className="onboarding-space">
    <Link className="onboarding-link" to="/app/shipments">Back to shipments</Link>
    <Link className="onboarding-link" to={`/app/orders/${row.orderId}`}>View order</Link>
    {context.permissions.includes("tracking.read") && <Link className="onboarding-link" to={`/app/tracking/${row.id}`}>View tracking</Link>}
    {context.permissions.includes("labels.read") && <Link className="onboarding-link" to={`/app/labels?shipment=${row.id}`}>Manage labels</Link>}
    <Card title={`Shipment for ${row.order.merchantNumber}`}>
      <dl className="onboarding-facts">
        <div><dt>Courier</dt><dd>{row.provider.name}</dd></div><div><dt>AWB</dt><dd>{row.awb}</dd></div>
        <div><dt>Shipment status</dt><dd>{statusLabels[row.status]}</dd></div><div><dt>Environment</dt><dd>{label(row.environment)}</dd></div>
        <div><dt>Service</dt><dd>{row.serviceCode}</dd></div><div><dt>Booked</dt><dd>{date(row.bookedAt)}</dd></div>
        <div><dt>Package</dt><dd>{row.weightKg} kg · {row.lengthCm} × {row.widthCm} × {row.heightCm} cm</dd></div>
        {row.cancelledAt && <div><dt>Cancelled</dt><dd>{date(row.cancelledAt)}</dd></div>}
      </dl>
      <ul className="onboarding-list">{row.items.map((item) => <li key={item.line}><strong>{item.productName}</strong><span>{item.quantity} units</span></li>)}</ul>
    </Card>
    <ShipmentActions context={context} row={row} />
    <ShipmentActivity tenant={tenant} shipment={row.id} />
  </div>;
}
