import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { cancellationReason, shipmentsApi, type Kind, type Shipment } from "@/services/shipments-api";
import type { TenantContext } from "@/services/tenant-api";
import { errorMessage } from "../auth/forms";
import { BillingRecords, label } from "../billing/Records";
import { Card, date, Failure, Loading } from "../onboarding/common";
import { operationPath, shippingKey } from "./ShipmentBooking";

export function ShipmentList({ tenant }: { tenant: string }) {
  return <BillingRecords title="Shipment list" queryKey={[...shippingKey(tenant), "list"]} load={(signal, cursor) => shipmentsApi.list(tenant, signal, cursor)}
    render={(row) => <><Link className="onboarding-link" to={`/app/shipments/${row.id}`}>{row.order.merchantNumber}</Link>
      <span>{row.provider.name} · {label(row.state)} · {label(row.environment)}</span><span>AWB {row.awb}</span><span>{date(row.bookedAt)}</span></>} />;
}

export function ShipmentActivity({ tenant, shipment }: { tenant: string; shipment?: string }) {
  const [kind, setKind] = useState<Kind | "">("");
  return <div className="onboarding-space">
    <label className="onboarding-form">Operation type<select value={kind} onChange={(event) => setKind(event.target.value as Kind | "")}>
      <option value="">All operations</option><option value="BOOKING">Bookings</option><option value="PICKUP">Pickup requests</option>
      <option value="CANCELLATION">Cancellations</option></select></label>
    <BillingRecords title={shipment ? "Courier activity" : "Booking and pickup history"} queryKey={[...shippingKey(tenant), "history", shipment, kind]}
      load={(signal, cursor) => shipmentsApi.operations(tenant, signal, cursor, { kind, ...(shipment && { shipmentId: shipment }) })}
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
  const providers = useQuery({ queryKey: [...shippingKey(id), "provider-actions"],
    queryFn: ({ signal }) => shipmentsApi.providers(id, signal), gcTime: 0 });
  const provider = providers.data?.items.find((item) => item.id === row.providerId);
  const allowsPickup = !row.pickupConfirmed && provider?.capabilities.includes("PICKUP") && context.permissions.includes("shipments.update");
  const allowsCancellation = provider?.capabilities.includes("CANCELLATION") && context.permissions.includes("shipments.cancel");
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
  return <Card title="Pickup and cancellation">
    {providers.error && <Failure failure={providers.error} />}
    {row.pickupConfirmed && <p>Pickup request confirmed by the courier.</p>}
    {!providers.isPending && !allowsPickup && !allowsCancellation && <p>There are no available courier actions for this shipment.</p>}
    <div className="onboarding-controls">
      {allowsPickup && <button className="shipping-button secondary" disabled={mutation.isPending} onClick={() => { mutation.reset(); setCurrent("pickup"); }}>Request pickup</button>}
      {allowsCancellation && <button className="shipping-button secondary" disabled={mutation.isPending} onClick={() => { mutation.reset(); setCurrent("cancel"); }}>Cancel shipment</button>}
    </div>
    {current && <form className="onboarding-form" onSubmit={send} key={current}>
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
    {context.permissions.includes("tracking.read") && <Link className="onboarding-link" to={`/app/tracking/${row.id}`}>View tracking</Link>}
    {context.permissions.includes("labels.read") && <Link className="onboarding-link" to={`/app/labels?shipment=${row.id}`}>Manage labels</Link>}
    <Card title={`Shipment for ${row.order.merchantNumber}`}>
      <dl className="onboarding-facts">
        <div><dt>Courier</dt><dd>{row.provider.name}</dd></div><div><dt>AWB</dt><dd>{row.awb}</dd></div>
        <div><dt>Shipment status</dt><dd>{label(row.state)}</dd></div><div><dt>Environment</dt><dd>{label(row.environment)}</dd></div>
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
