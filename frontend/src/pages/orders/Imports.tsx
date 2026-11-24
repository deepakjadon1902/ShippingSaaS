import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ordersApi } from "@/services/orders-api";
import { errorMessage } from "../auth/forms";
import { BillingRecords } from "../billing/Records";
import { Card, date, Failure, Loading, More } from "../onboarding/common";
import { DownloadWorkbook } from "./DownloadWorkbook";

const importPath = (id: string) => `/app/imports/${id}`;
const keyFor = (id: string) => ["businesses", "imports", id] as const;
const label = (state: string) => ({ PREVIEW: "Ready to preview", PROCESSING: "Importing", VALID: "Ready", INVALID: "Invalid", DUPLICATE: "Duplicate",
  IMPORTED: "Imported", QUEUED: "Queued", COMPLETED: "Completed", FAILED: "Failed", EXPIRED: "Expired" })[state] ?? state;

export function ImportDirectory({ tenant }: { tenant: string }) {
  const navigate = useNavigate();
  const [file, setFile] = useState<File>();
  const config = useQuery({ queryKey: [...keyFor(tenant), "config"], queryFn: ({ signal }) => ordersApi.importConfig(tenant, signal) });
  const upload = useMutation({ mutationFn: (mapping: Record<string, number>) => {
    if (!file || !config.data) throw new Error("Choose an Excel workbook first.");
    if (!file.name.toLowerCase().endsWith(".xlsx")) throw new Error("Choose an .xlsx workbook.");
    if (file.size > config.data.bytes) throw new Error("The workbook exceeds the configured file size limit.");
    return ordersApi.upload(tenant, file, mapping);
  }, onSuccess: (result) => { void navigate(importPath(result.id)); } });

  return <div className="onboarding-space">
    <Card title="Import orders from Excel">
      <p>Use one row per order and put additional products on the Additional Items worksheet. Review the preview before importing.</p>
      <DownloadWorkbook filename="order-import-template.xlsx" text="Download Excel template" load={() => ordersApi.template(tenant)} />
      {config.error && <Failure failure={config.error} retry={() => { void config.refetch(); }} />}
      {config.isPending && <Loading text="Loading workbook limits…" />}
      {config.data && <form className="onboarding-form" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const mapping = Object.fromEntries([...data.entries()].filter(([name, value]) => name.startsWith("map-") && value)
          .map(([name, value]) => [name.slice(4), Number(value)]));
        upload.mutate(mapping);
      }}>
        <label>Excel workbook<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required
          onChange={(event) => { setFile(event.target.files?.[0]); upload.reset(); }} /></label>
        <p>Up to {Math.floor(config.data.bytes / 1024).toLocaleString()} KiB and {config.data.rows.toLocaleString()} data rows across both sheets.</p>
        <details className="onboarding-version"><summary>Map columns manually</summary>
          <p>Enter a column number for any field with a different header. Column A is 1. Leave a field blank to match its header automatically.</p>
          <div className="onboarding-fields">{config.data.columns.map(({ field, title, required }) => <label key={field}>{title}{required ? " (required)" : ""}
            <input type="number" name={`map-${field}`} min={1} max={config.data.maxColumns} placeholder="Automatic" /></label>)}</div>
        </details>
        {upload.error && <p className="portal-error" role="alert">{errorMessage(upload.error)}</p>}
        <button className="shipping-button" disabled={upload.isPending}>{upload.isPending ? "Checking workbook…" : "Preview workbook"}</button>
      </form>}
    </Card>
    <BillingRecords title="Import history" queryKey={[...keyFor(tenant), "history"]} load={(signal, cursor) => ordersApi.imports(tenant, signal, cursor)}
      render={(row) => <><Link className="onboarding-link" to={importPath(row.id)}>{row.filename}</Link><span>{label(row.state)}</span>
        <span>{row.importedRows} imported · {row.invalidRows} invalid · {row.duplicateRows} duplicates</span><span>{date(row.createdAt)}</span></>} />
  </div>;
}

export function ImportPreview({ tenant }: { tenant: string }) {
  const { importId = "" } = useParams();
  const cache = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const key = [...keyFor(tenant), importId];
  const job = useQuery({ queryKey: key, queryFn: ({ signal }) => ordersApi.import(tenant, importId, signal), gcTime: 0,
    refetchInterval: (query) => ["PROCESSING", "QUEUED"].includes(query.state.data?.state ?? "") ? 3_000 : false });
  const rows = useInfiniteQuery({ queryKey: [...key, "rows", job.data?.importedRows, job.data?.state], gcTime: 0,
    queryFn: ({ signal, pageParam }) => ordersApi.rows(tenant, importId, signal, pageParam), enabled: Boolean(job.data), initialPageParam: undefined as string | undefined,
    getNextPageParam: (result) => result.nextCursor ?? undefined });
  const submit = useMutation({ mutationFn: () => ordersApi.confirm(tenant, importId), onSuccess: async (result) => {
    setConfirming(false);
    cache.setQueryData(key, result);
    await cache.invalidateQueries({ queryKey: keyFor(tenant) });
  } });
  if (job.error) return <Failure failure={job.error} retry={() => { void job.refetch(); }} />;
  if (job.isPending) return <Loading text="Loading import…" />;
  const record = job.data;
  const items = rows.data?.pages.flatMap((page) => page.items) ?? [];
  const live = record.state === "PROCESSING" || record.state === "QUEUED";
  return <div className="onboarding-space">
    <Link className="onboarding-link" to="/app/imports">Back to imports</Link>
    <Card title={record.filename}>
      <p role="status"><span className="shipping-tag">{label(record.state)}</span></p>
      <dl className="onboarding-facts"><div><dt>Scanned rows</dt><dd>{record.rowCount}</dd></div>
        <div><dt>Valid orders</dt><dd>{record.validRows}</dd></div><div><dt>Invalid rows</dt><dd>{record.invalidRows}</dd></div>
        <div><dt>Duplicate orders</dt><dd>{record.duplicateRows}</dd></div><div><dt>Imported orders</dt><dd>{record.importedRows}</dd></div>
        <div><dt>Uploaded</dt><dd>{date(record.createdAt)}</dd></div>{record.completedAt && <div><dt>Finished</dt><dd>{date(record.completedAt)}</dd></div>}</dl>
      {live && <p role="status">{record.importedRows} of {record.validRows} valid orders imported. Processing continues in the background.</p>}
      {record.state === "FAILED" && <p className="portal-error">{record.errorCode === "IMPORT_ACCESS_REVOKED" ? "Order access changed before the import finished." : "Import paused or ended before all rows could be saved. Contact support with the import ID."}</p>}
      {record.state === "EXPIRED" && <p>Upload the workbook again to generate a new preview.</p>}
      <div className="onboarding-controls">
        {record.state === "PREVIEW" && record.validRows > 0 && <button className="shipping-button" onClick={() => setConfirming(true)}>Import valid orders</button>}
        {(record.invalidRows > 0 || record.duplicateRows > 0) && <DownloadWorkbook filename="failed-order-rows.xlsx" text="Download failed rows" load={() => ordersApi.failed(tenant, record.id)} />}
      </div>
    </Card>
    {confirming && <Card title="Confirm import"><p>Create {record.validRows} draft orders from the valid rows?</p>
      {submit.error && <p role="alert" className="portal-error">{errorMessage(submit.error)}</p>}
      <div className="onboarding-controls"><button className="shipping-button" disabled={submit.isPending} onClick={() => submit.mutate()}>Confirm valid rows</button>
        <button className="shipping-button secondary" disabled={submit.isPending} onClick={() => setConfirming(false)}>Go back</button></div>
    </Card>}
    <Card title="Workbook rows">
      {rows.error ? <Failure failure={rows.error} /> : rows.isPending ? <Loading text="Loading workbook rows…" /> :
        <div className="portal-table-wrap"><table className="portal-table"><caption className="sr-only">Import results by row</caption>
          <thead><tr><th scope="col">Location</th><th scope="col">Order</th><th scope="col">Status</th><th scope="col">Issues</th></tr></thead>
          <tbody>{items.map((row) => <tr key={`${row.sheet}-${row.row}`}><th scope="row">{row.sheet} · {row.row}</th><td>{row.orderId ?
            <Link to={`/app/orders/${row.orderId}`} className="onboarding-link">{row.merchantNumber}</Link> : row.merchantNumber ?? "—"}</td>
            <td><span className="shipping-tag">{label(row.state)}</span></td><td>{row.errors?.length ? <ul>{row.errors.map((entry, index) =>
              <li key={`${entry.field}-${index}`}>{entry.field} · {entry.message}</li>)}</ul> : "—"}</td></tr>)}</tbody>
        </table></div>}
      <More hasNextPage={rows.hasNextPage} fetching={rows.isFetchingNextPage} load={() => { void rows.fetchNextPage(); }} />
    </Card>
  </div>;
}

export function FailedImportJobs() {
  return <BillingRecords title="Failed order import jobs" queryKey={["platform", "orders", "failed imports"]} load={ordersApi.jobs}
    render={(row) => <><strong>{row.subjectId}</strong><span>{row.attempts} attempts</span><span>{row.lastError ?? "Needs review"}</span><span>{date(row.runAt)}</span></>} />;
}
