import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { labelsApi, labelStates, labelTypes, merchantFormats, type LabelBatch, type LabelCommand, type LabelType, type ShippingLabel } from "@/services/labels-api";
import type { TenantContext } from "@/services/tenant-api";
import { BillingRecords, label as titleCase } from "../billing/Records";
import { Card, date, Failure, Loading, More } from "../onboarding/common";
import { DownloadWorkbook as DownloadFile } from "../orders/DownloadWorkbook";

const descriptions = {
  A4: "A4 · 210 × 297 mm", THERMAL_4X6: "Thermal · 4 × 6 in", THERMAL_100X150: "Thermal · 100 × 150 mm",
  PROVIDER_PDF: "Courier PDF · original size",
};
const kinds: Record<LabelType, string> = { MERCHANT_BRANDED: "Merchant-branded label", OFFICIAL_COURIER: "Official courier label" };
const reasons: Record<string, string> = {
  LABEL_SHIPMENT_INELIGIBLE: "Shipment unavailable for this request.",
  LABEL_PROVIDER_UNVERIFIED: "Official labels are unverified for this courier account.",
  LABEL_STORAGE_UNAVAILABLE: "Private label storage is unavailable.",
  LABEL_STORAGE_FAILURE: "The private file could not be stored or opened.",
  LABEL_ADDRESS_INVALID: "The confirmed booking is missing required printable details.",
  LABEL_ACCESS_CHANGED: "Access changed after the request was queued.",
  LABEL_CONTENT_TOO_LONG: "The details exceed the printable area for this size.",
  LABEL_UNSUPPORTED_TEXT: "The label fonts cannot display some shipment text.",
  INVALID_PROVIDER_PDF: "The courier returned a PDF that failed validation.",
  UNSAFE_PROVIDER_URL: "The courier returned an unapproved download URL.",
  PROVIDER_TEMPORARY: "The courier document is temporarily unavailable.",
  PROVIDER_UNCERTAIN: "The courier request needs platform review.",
  PROVIDER_LABEL_EXPIRED: "The provider label has expired.",
};
const message = (code: string) => reasons[code] ?? titleCase(code);
const key = (tenant: string) => ["businesses", tenant, "labels"];
const adminKey = ["platform", "labels"];

function PrintLabel({ tenant, id }: { tenant: string; id: string }) {
  const print = useMutation({ mutationFn: async (tab: Window) => {
    try {
      await labelsApi.print(tenant, id);
      const file = await labelsApi.file(tenant, id);
      const url = URL.createObjectURL(file);
      tab.location.replace(url);
      window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    } catch (error) {
      tab.close();
      throw error;
    }
  } });
  const [blocked, setBlocked] = useState(false);
  return <>
    <button className="shipping-button secondary" type="button" disabled={print.isPending} onClick={() => {
      const tab = window.open("about:blank", "_blank");
      setBlocked(!tab);
      if (tab) { tab.opener = null; print.mutate(tab); }
    }}>Print PDF</button>
    {blocked && <p role="alert">Allow a new tab to open the label for printing.</p>}
    {print.isSuccess && <p role="status">PDF opened for printing. Use the viewer’s Print command and Actual size.</p>}
    {print.error && <Failure failure={print.error} />}
  </>;
}

function FileActions({ tenant, row, canPrint, canGenerate }: { tenant: string; row: ShippingLabel; canPrint: boolean; canGenerate: boolean }) {
  const cache = useQueryClient();
  const retry = useMutation({ mutationFn: () => labelsApi.retry(tenant, row.id),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: key(tenant) }); } });
  return <>
    {canPrint && row.state === "READY" && <div className="onboarding-controls">
      <DownloadFile filename={row.filename} text="Download PDF" load={() => labelsApi.file(tenant, row.id)} />
      <PrintLabel tenant={tenant} id={row.id} />
    </div>}
    {canGenerate && row.canRetry && row.state === "FAILED" && <button className="shipping-button secondary"
      disabled={retry.isPending} onClick={() => retry.mutate()}>Retry label</button>}
    {retry.error && <Failure failure={retry.error} />}
  </>;
}

function LabelDetails({ row }: { row: ShippingLabel }) {
  return <>
    <strong>{row.order} · {kinds[row.type]}</strong>
    <span>{titleCase(row.state)} · {descriptions[row.format]}{row.pageCount ? ` · ${row.pageCount} page${row.pageCount === 1 ? "" : "s"}` : ""}</span>
    {row.format === "PROVIDER_PDF" && row.widthPt && row.heightPt && <span>{(row.widthPt * 25.4 / 72).toFixed(1)} × {(row.heightPt * 25.4 / 72).toFixed(1)} mm</span>}
    <span>AWB {row.awb}{row.provider && ` · ${row.provider}`}</span>
    <span>{date(row.createdAt)}{row.expiresAt && ` · Expires ${date(row.expiresAt)}`}</span>
    {row.errorCode && <span>{message(row.errorCode)}</span>}
  </>;
}

function LabelRequest({ tenant, onCreated }: { tenant: string; onCreated: (id: string) => void }) {
  const [params] = useSearchParams();
  const selected = params.get("shipment");
  const [shipments, setShipments] = useState<string[]>([]);
  const [kind, setKind] = useState<LabelType>("MERCHANT_BRANDED");
  const [format, setFormat] = useState<(typeof merchantFormats.options)[number]>("A4");
  const [accent, setAccent] = useState<"SLATE" | "TEAL">("SLATE");
  const [includePhone, setPhone] = useState(false);
  const [includeContact, setContact] = useState(false);
  const [includeProducts, setProducts] = useState(true);
  const previous = useRef<{ input: string; id: string }>(null);
  const cache = useQueryClient();
  const query = useInfiniteQuery({ queryKey: [...key(tenant), "shipments"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => labelsApi.shipments(tenant, signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined,
    gcTime: 0 });
  const submit = useMutation({ mutationFn: (command: LabelCommand) => {
    const input = JSON.stringify(command);
    if (previous.current?.input !== input) previous.current = { input, id: crypto.randomUUID() };
    return labelsApi.create(tenant, command, previous.current.id);
  }, onSuccess: ({ id }) => {
    previous.current = null;
    setShipments([]);
    onCreated(id);
    void cache.invalidateQueries({ queryKey: key(tenant) });
  } });
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  const visibleRows = selected ? [...rows].sort((a, b) => Number(b.id === selected) - Number(a.id === selected)) : rows;
  const storage = query.data?.pages[0]?.storageAvailable;
  function requestLabels(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shipments.length || submit.isPending) return;
    if (kind === "OFFICIAL_COURIER") submit.mutate({ type: kind, shipmentIds: shipments });
    else submit.mutate({ type: kind, shipmentIds: shipments, options: { format, accent, includePhone, includeContact, includeProducts } });
  }
  return <Card title="Generate labels">
    {storage === false && <p role="status">Private label storage is unavailable.</p>}
    <form className="onboarding-form" onSubmit={requestLabels}>
      <label>Label type<select value={kind} onChange={(event) => { setKind(labelTypes.parse(event.target.value)); setShipments([]); }}>
        {labelTypes.options.map((value) => <option key={value} value={value}>{kinds[value]}</option>)}
      </select></label>
      {kind === "MERCHANT_BRANDED" ? <>
        <label>Paper size<select value={format} onChange={(event) => setFormat(merchantFormats.parse(event.target.value))}>
          {merchantFormats.options.map((value) => <option key={value} value={value}>{descriptions[value]}</option>)}
        </select></label>
        <label>Brand accent<select value={accent} onChange={(event) => setAccent(event.target.value as typeof accent)}>
          <option value="SLATE">Slate</option><option value="TEAL">Teal</option>
        </select></label>
        <div className="onboarding-controls">
          <label className="onboarding-checkbox"><input type="checkbox" checked={includePhone} onChange={(event) => setPhone(event.target.checked)} /> Include recipient phone</label>
          <label className="onboarding-checkbox"><input type="checkbox" checked={includeContact} onChange={(event) => setContact(event.target.checked)} /> Include merchant contact</label>
          <label className="onboarding-checkbox"><input type="checkbox" checked={includeProducts} onChange={(event) => setProducts(event.target.checked)} /> Include product summary</label>
        </div>
      </> : <p>Official labels use the document supplied by the courier.</p>}
      <fieldset>
        <legend>Confirmed shipments</legend>
        {query.error && <Failure failure={query.error} />}
        {query.isPending && <Loading text="Loading confirmed shipments…" />}
        {query.isSuccess && !rows.length && <p>No confirmed shipments are available.</p>}
        <ul className="onboarding-list">{visibleRows.map((row) => {
          const error = kind === "OFFICIAL_COURIER" ? row.officialError : row.merchantError;
          const checked = shipments.includes(row.id);
          return <li key={row.id}><label className="onboarding-checkbox">
            <input type="checkbox" checked={checked} disabled={!!error || (!checked && shipments.length === 20)}
              onChange={(event) => setShipments((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} />
            {" "}{row.order} · {row.awb} · {row.provider}
          </label>{error && <span>{message(error)}</span>}</li>;
        })}</ul>
        <More hasNextPage={query.hasNextPage} fetching={query.isFetchingNextPage} load={() => { void query.fetchNextPage(); }} />
      </fieldset>
      <div className="onboarding-controls">
        <button className="shipping-button" type="submit" disabled={!shipments.length || submit.isPending}>
          {shipments.length <= 1 ? "Generate label" : `Generate ${shipments.length} labels`}
        </button>
        <span>{shipments.length} of 20 selected</span>
      </div>
      {submit.error && <Failure failure={submit.error} />}
    </form>
  </Card>;
}

function BatchResults({ tenant, detail, canPrint, canGenerate }: { tenant: string; detail: LabelBatch; canPrint: boolean; canGenerate: boolean }) {
  return <Card title="Batch results">
    <p role="status">{detail.ready} ready · {detail.pending} pending · {detail.failed} unsuccessful</p>
    {canPrint && !detail.pending && <DownloadFile filename={`labels-${detail.id}.zip`} text="Download batch ZIP"
      load={() => labelsApi.archive(tenant, detail.id)} />}
    <ol className="onboarding-list">{detail.items.map(({ position, label, rejection }) => <li key={position}>
      {label ? <><LabelDetails row={label} /><FileActions tenant={tenant} row={label} canPrint={canPrint} canGenerate={canGenerate} /></> :
        <span>Item {position} · {message(rejection ?? "LABEL_SHIPMENT_INELIGIBLE")}</span>}
    </li>)}</ol>
  </Card>;
}

export function LabelsWorkspace({ context }: { context: TenantContext }) {
  const tenant = context.tenant.id;
  const canGenerate = context.permissions.includes("labels.create");
  const canPrint = context.permissions.includes("labels.print");
  const [batchId, setBatchId] = useState<string>();
  const [type, setType] = useState<LabelType | "">("");
  const [state, setState] = useState<(typeof labelStates.options)[number] | "">("");
  const batch = useQuery({ queryKey: [...key(tenant), "batch", batchId], enabled: !!batchId, gcTime: 0,
    queryFn: ({ signal }) => labelsApi.batch(tenant, batchId!, signal), refetchInterval: (query) => query.state.data?.pending ? 2_000 : false });
  return <div className="onboarding-space" key={tenant}>
    {canGenerate && <LabelRequest tenant={tenant} onCreated={setBatchId} />}
    {batch.data && <BatchResults tenant={tenant} detail={batch.data} canPrint={canPrint} canGenerate={canGenerate} />}
    {batch.error && <Failure failure={batch.error} />}
    <div className="onboarding-controls">
      <label>History type <select value={type} onChange={(event) => setType(event.target.value ? labelTypes.parse(event.target.value) : "")}>
        <option value="">All types</option>{labelTypes.options.map((value) => <option key={value} value={value}>{kinds[value]}</option>)}
      </select></label>
      <label>Generation status <select value={state} onChange={(event) => setState(event.target.value ? labelStates.parse(event.target.value) : "")}>
        <option value="">All statuses</option>{labelStates.options.map((value) => <option key={value} value={value}>{titleCase(value)}</option>)}
      </select></label>
    </div>
    <BillingRecords title="Label history" queryKey={[...key(tenant), "history", type, state, batch.data?.pending]}
      load={(signal, cursor) => labelsApi.list(tenant, signal, cursor, { ...(type && { type }), ...(state && { state }) })}
      render={(row) => <><LabelDetails row={row} /><Link className="onboarding-link" to={`/app/shipments/${row.shipmentId}`}>View shipment</Link>
        <FileActions tenant={tenant} row={row} canPrint={canPrint} canGenerate={canGenerate} /></>} />
    <BillingRecords title="Batch history" queryKey={[...key(tenant), "batches", batch.data?.pending]}
      load={(signal, cursor) => labelsApi.batches(tenant, signal, cursor)}
      render={(row) => <><strong>{kinds[row.type]}</strong><span>{date(row.createdAt)} · {row.items.length} shipment requests</span>
        <span>{row.ready} ready · {row.pending} pending · {row.failed} unsuccessful</span>
        <button className="shipping-button secondary" onClick={() => setBatchId(row.id)}>View batch results</button></>} />
  </div>;
}

export function LabelMonitoring() {
  const cache = useQueryClient();
  const summary = useQuery({ queryKey: adminKey, queryFn: ({ signal }) => labelsApi.monitoring(signal), gcTime: 0 });
  const retry = useMutation({ mutationFn: labelsApi.adminRetry, onSuccess: () => { void cache.invalidateQueries({ queryKey: adminKey }); } });
  if (summary.isPending) return <Loading text="Loading label monitoring…" />;
  if (summary.error) return <Failure failure={summary.error} />;
  const data = summary.data;
  return <div className="onboarding-space">
    <Card title="Label operations">
      <dl className="onboarding-facts">
        <div><dt>Labels requested in 24 hours</dt><dd>{data.volume}</dd></div>
        <div><dt>Pending jobs</dt><dd>{data.pending}</dd></div><div><dt>Pending batches</dt><dd>{data.batches}</dd></div>
        <div><dt>Failed jobs</dt><dd>{data.dead}</dd></div><div><dt>Unavailable labels</dt><dd>{data.unavailable}</dd></div>
        <div><dt>Expired labels</dt><dd>{data.expired}</dd></div><div><dt>Private storage</dt><dd>{data.storageAvailable ? "Configured" : "Unavailable"}</dd></div>
        <div><dt>Storage failures</dt><dd>{data.storageFailures}</dd></div><div><dt>Provider response failures</dt><dd>{data.providerFailures}</dd></div>
        <div><dt>Recorded attempts failed</dt><dd>{data.attemptsFailedSample === 500 ? "500+" : data.attemptsFailedSample}</dd></div>
      </dl>
    </Card>
    <Card title="Courier label capabilities">
      <ul className="onboarding-list">{data.providers.map((row) => <li key={row.id}><strong>{row.name}</strong><span>{titleCase(row.state)}</span></li>)}</ul>
    </Card>
    {retry.isSuccess && <p role="status">Label retry queued.</p>}
    {retry.error && <Failure failure={retry.error} />}
    <BillingRecords title="Failed generation attempts" queryKey={[...adminKey, "failed"]} load={labelsApi.failed}
      render={(row) => <><strong>{row.type ? kinds[row.type] : "Label job"}</strong><span>{row.labelId}</span>
        <span>{titleCase(row.state)} · {row.attempts} attempts · {date(row.updatedAt)}</span><span>{message(row.lastError)}</span>
        {row.canRetry && <button className="shipping-button secondary" disabled={retry.isPending} onClick={() => retry.mutate(row.labelId)}>Retry label job</button>}
      </>} />
  </div>;
}
