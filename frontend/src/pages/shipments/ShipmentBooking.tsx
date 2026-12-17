import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { shipmentsApi, type Availability, type Provider, type Quote } from "@/services/shipments-api";
import { ordersApi } from "@/services/orders-api";
import { errorMessage } from "../auth/forms";
import { BillingRecords, label } from "../billing/Records";
import { Card, date, Failure, Loading, More } from "../onboarding/common";

export const shippingKey = (tenant: string) => ["businesses", "shipping", tenant] as const;
export const operationPath = (id: string) => `/app/shipment-activity/${id}`;
export const displayPrice = (value: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));

export function ReadyToShip({ tenant, canBook }: { tenant: string; canBook: boolean }) {
  return <BillingRecords title="Ready to ship" queryKey={[...shippingKey(tenant), "ready"]}
    load={(signal, cursor) => shipmentsApi.ready(tenant, signal, cursor)} render={(row) => <>
      <strong>{row.merchantNumber}</strong><span>{label(row.state)} · {row.paymentMode} · {row.postalCode}</span>
      {row.country === "IN" && row.weightKg && row.lengthCm && row.widthCm && row.heightCm ? <>
        <span>{row.weightKg} kg · {row.lengthCm} × {row.widthCm} × {row.heightCm} cm</span>
        {canBook && <Link className="shipping-button secondary" to={`/app/create-shipment/${row.id}`}>Check courier services</Link>}
      </> : <Link className="onboarding-link" to={`/app/orders/${row.id}`}>Review order and package details</Link>}
    </>} />;
}

function ProviderOffer({ tenant, orderId, provider, onQuote }: { tenant: string; orderId: string; provider: Provider; onQuote: (quote: Quote) => void }) {
  const service = useMutation({ mutationFn: () => shipmentsApi.serviceability(tenant, { orderId, providerId: provider.id }) });
  const rates = useMutation({ mutationFn: () => shipmentsApi.quote(tenant, { orderId, providerId: provider.id }), onSuccess: onQuote });
  const result: Availability | undefined = service.data;
  return <li><strong>{provider.name}</strong>
    <span>{provider.availability === "CONFIGURED" ? provider.capabilities.map(label).join(", ") : "Unavailable for shipment operations"}</span>
    {provider.availability !== "CONFIGURED" && <span>{
      provider.unavailableReason === "UNVERIFIED_CONTRACT" ? "No verified integration for this environment." :
      provider.unavailableReason === "PROVIDER_DISABLED" ? "This courier is disabled." :
      provider.unavailableReason === "CREDENTIAL_UNAVAILABLE" ? "The assigned courier account is unavailable. Contact your administrator." :
      "No verified capabilities are available."}</span>}
    {provider.verificationNote && <span>{provider.verificationNote}</span>}
    {result && <div><strong>{result.available ? "Serviceable" : "Unavailable for this order"}</strong> <span>{date(result.checkedAt)}</span>
      {result.limitations.map((item) => <p key={item}>{item}</p>)}</div>}
    <div className="onboarding-controls">
      {provider.capabilities.includes("SERVICEABILITY") && <button className="shipping-button secondary" disabled={service.isPending}
        onClick={() => service.mutate()}>{service.isPending ? "Checking…" : "Check serviceability"}</button>}
      {provider.capabilities.includes("RATES") && <button className="shipping-button secondary" disabled={rates.isPending}
        onClick={() => rates.mutate()}>{rates.isPending ? "Fetching…" : "Get courier rate"}</button>}
    </div>
    {(service.error || rates.error) && <p role="alert" className="portal-error">{errorMessage(service.error ?? rates.error)}</p>}
  </li>;
}

export function BookShipment({ tenant }: { tenant: string }) {
  const { orderId = "" } = useParams();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [selected, select] = useState<string>();
  const command = useRef<{ payload: string; key: string }>(null);
  const order = useQuery({ queryKey: ["businesses", "orders", tenant, orderId], gcTime: 0,
    queryFn: ({ signal }) => ordersApi.detail(tenant, orderId, signal) });
  const providers = useInfiniteQuery({ queryKey: [...shippingKey(tenant), "providers"], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => shipmentsApi.providers(tenant, signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined });
  const rows = providers.data?.pages.flatMap((page) => page.items) ?? [];
  const booking = useMutation({ mutationFn: (input: { providerId: string; quoteId?: string; serviceCode?: string }) => {
    const payload = JSON.stringify([orderId, input]);
    if (command.current?.payload !== payload) command.current = { payload, key: crypto.randomUUID() };
    return shipmentsApi.book(tenant, { orderId, ...input }, command.current.key);
  }, onSuccess: (operation) => {
    void cache.invalidateQueries({ queryKey: shippingKey(tenant) });
    void navigate(operationPath(operation.id));
  } });
  const quote = quotes.find((entry) => entry.id === selected);
  const direct = rows.filter((row) => row.capabilities.includes("SHIPMENT_BOOKING") && !row.requiresQuote);
  function bookDirect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    booking.mutate({ providerId: String(form.get("provider")), serviceCode: String(form.get("service")) });
  }
  if (order.isPending) return <Loading text="Checking the order…" />;
  if (order.error) return <Failure failure={order.error} />;
  const activeShipment = order.data.fulfillment.shipments.find((shipment) => shipment.active);
  const activeBooking = order.data.fulfillment.booking;
  if (activeShipment || activeBooking?.active) return <Card title="Existing fulfillment">
    <p>This order already has {activeShipment ? "an active shipment" : "a booking in progress"}.</p>
    {activeShipment ? <Link className="onboarding-link" to={`/app/shipments/${activeShipment.id}`}>View shipment</Link> :
      activeBooking && <Link className="onboarding-link" to={operationPath(activeBooking.id)}>View existing booking</Link>}
  </Card>;
  if (!["CONFIRMED", "READY_TO_SHIP"].includes(order.data.state)) return <Card title="Order needs preparation">
    <p>Confirm the order before choosing a courier.</p><Link className="onboarding-link" to={`/app/orders/${orderId}`}>Review order</Link>
  </Card>;
  return <div className="onboarding-space">
    <Link className="onboarding-link" to="/app/create-shipment">Back to ready orders</Link>
    <Card title="Serviceability checker">
      {providers.error ? <Failure failure={providers.error} /> : providers.isPending ? <Loading text="Loading assigned couriers…" /> :
        rows.length ? <ul className="onboarding-list">{rows.map((provider) => <ProviderOffer key={provider.id} tenant={tenant} orderId={orderId} provider={provider}
          onQuote={(quote) => setQuotes((list) => [...list.filter((row) => row.provider.id !== quote.provider.id), quote])} />)}</ul> :
          <p>There are no active courier assignments for this business.</p>}
      <More hasNextPage={providers.hasNextPage} fetching={providers.isFetchingNextPage} load={() => { void providers.fetchNextPage(); }} />
    </Card>
    <Card title="Courier rate comparison">
      {quotes.length ? <ul className="onboarding-list">{quotes.map((row) => {
        const eligible = rows.some((entry) => entry.id === row.provider.id && entry.capabilities.includes("SHIPMENT_BOOKING"));
        return <li key={row.id}><strong>{row.provider.name} · {row.serviceName}</strong><span>{displayPrice(row.amount)} {row.estimated ? "estimated by courier" : "courier quote"}</span>
          <span>Retrieved {date(row.createdAt)} · {row.sourceExpiry ? "Courier expiry" : "Booking window ends"} {date(row.expiresAt)}</span>
          {eligible && <button className="shipping-button secondary" onClick={() => select(row.id)}>Select {row.provider.name} rate</button>}</li>;
      })}</ul> : <p>Request rates from an assigned courier to compare its returned price.</p>}
    </Card>
    {quote && <Card title="Book shipment"><p>{quote.provider.name} · {quote.serviceName} · {displayPrice(quote.amount)}</p>
      <button className="shipping-button" disabled={booking.isPending || new Date(quote.expiresAt) <= new Date()}
        onClick={() => booking.mutate({ providerId: quote.provider.id, quoteId: quote.id })}>Confirm shipment booking</button></Card>}
    {!quote && direct.length > 0 && <Card title="Book shipment without a rate quote"><form className="onboarding-form" onSubmit={bookDirect}>
      <label>Assigned courier<select name="provider">{direct.map((row) => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
      <label>Courier service code<input name="service" maxLength={64} required /></label>
      <button className="shipping-button" disabled={booking.isPending}>Confirm shipment booking</button>
    </form></Card>}
    {booking.error && <p role="alert" className="portal-error">{errorMessage(booking.error)}</p>}
  </div>;
}

export function OperationDetail({ tenant, canReadLabels }: { tenant: string; canReadLabels: boolean }) {
  const { operationId = "" } = useParams();
  const query = useQuery({ queryKey: [...shippingKey(tenant), "operation", operationId],
    queryFn: ({ signal }) => shipmentsApi.operation(tenant, operationId, signal), gcTime: 0,
    refetchInterval: (query) => ["QUEUED", "PENDING", "DISPATCHING", "UNCERTAIN"].includes(query.state.data?.state ?? "") ? 5000 : false });
  if (query.isPending) return <Loading text="Loading courier operation…" />;
  if (query.error) return <Failure failure={query.error} />;
  const operation = query.data;
  return <div className="onboarding-space">
    <Link to="/app/shipment-activity" className="onboarding-link">Back to booking history</Link>
    <Card title={`${label(operation.kind)} status`}>
      <p role="status"><strong>{label(operation.state)}</strong> · {operation.credential.assignment.provider.name}</p>
      {operation.state === "UNCERTAIN" && <p>The courier did not give a confirmed result. The request is held for reconciliation.</p>}
      {operation.state === "PENDING" && <p>The courier has accepted the request for processing.</p>}
      {(operation.state === "UNCERTAIN" || operation.state === "PENDING") && <p>Keep this request open. Share request {operation.id} with support if the result remains unresolved.</p>}
      {operation.state === "FAILED" && operation.kind === "BOOKING" && <p>This attempt is closed. Review the order and courier details before starting another booking.</p>}
      {operation.code === "TRACKING_CONFLICT" && <p>The cancellation response conflicts with a terminal tracking update. The shipment status is unchanged pending review.</p>}
      {operation.code === "SHIPMENT_PROGRESS_CHANGED" && <p>No courier request was sent because tracking showed the shipment had progressed.</p>}
      {operation.code && <p>{label(operation.code)}</p>}
      {operation.providerRef && <p>Courier reference {operation.providerRef}</p>}
      {operation.shipmentId && <Link to={`/app/shipments/${operation.shipmentId}`} className="onboarding-link">View shipment</Link>}
      {operation.kind === "BOOKING" && operation.state === "CONFIRMED" && operation.shipmentId && canReadLabels &&
        <Link to={`/app/labels?shipment=${operation.shipmentId}`} className="onboarding-link">Open shipping labels</Link>}
      <Link to={`/app/orders/${operation.orderId}`} className="onboarding-link">Back to order</Link>
    </Card>
    {!!operation.events?.length && <Card title="Operation history"><ul className="onboarding-list">{operation.events.map((event, index) =>
      <li key={`${event.createdAt}-${index}`}><strong>{label(event.state)}</strong><span>{date(event.createdAt)}</span>
        {event.code && <span>{label(event.code)}</span>}</li>)}</ul></Card>}
  </div>;
}
