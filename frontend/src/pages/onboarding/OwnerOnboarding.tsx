import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { ApiError } from "@/services/api-client";
import { CheckCircle2, FileText, FolderOpen, Trash2, UploadCloud } from "lucide-react";
import { onboardingApi, businessTypes, type ApplicationDetail, type BusinessType, type TenantDocument } from "@/services/onboarding-api";
import { useAuthForm } from "../auth/forms";
import { businessTypeNames, Card, date, Failure, History, Loading, states, SubmissionDetails } from "./common";

function ApplicationForm({ detail, onSave }: { detail: ApplicationDetail; onSave: () => Promise<void> }) {
  const { application, tenant, plans } = detail;
  const last = application?.latest;
  const infoRequired = application?.state === "INFORMATION_REQUESTED";
  const form = useAuthForm({
    legalName: last?.legalName ?? tenant.name, contactName: last?.contactName ?? application?.owner.name ?? "",
    phone: last?.phone ?? application?.owner.phone ?? "", businessType: (last?.businessType ?? "SOLE_PROPRIETOR") as BusinessType,
    address: last?.address ?? "", gstin: last?.gstin ?? "", monthlyVolume: String(last?.monthlyVolume ?? ""),
    requestedPlanId: last?.requestedPlanId ?? "", response: "",
  });
  return <Card title={infoRequired ? "Respond to reviewer" : "Business application"}>
    <form className="onboarding-form" onSubmit={form.submit(async (fields) => {
      await onboardingApi.submit(tenant.id, { ...fields, phone: fields.phone.replace(/[ .()-]/g, ""),
        monthlyVolume: Number(fields.monthlyVolume), gstin: fields.gstin || null,
        requestedPlanId: fields.requestedPlanId || null, response: fields.response || null });
      await onSave();
    })}>
      <div className="onboarding-fields">
        <label>Legal business name<input required maxLength={160} {...form.register("legalName")} /></label>
        <label>Contact person<input required maxLength={100} {...form.register("contactName")} /></label>
        <label>Business phone<input type="tel" required maxLength={22} {...form.register("phone")} /></label>
        <label>Business type<select {...form.register("businessType")}>
          {businessTypes.map((type) => <option key={type} value={type}>{businessTypeNames[type]}</option>)}
        </select></label>
        <label className="onboarding-full">Business address<textarea required minLength={12} maxLength={300} rows={3} {...form.register("address")} /></label>
        <label>GSTIN (optional)<input maxLength={15} {...form.register("gstin")} /></label>
        <label>Estimated shipments per month<input type="number" required min={0} max={10000000} {...form.register("monthlyVolume")} /></label>
        <label className="onboarding-full">Requested plan (optional)<select {...form.register("requestedPlanId")}>
          <option value="">No preference</option>
          {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · up to {plan.serviceLimit} services</option>)}
        </select></label>
        {infoRequired && <label className="onboarding-full">Response to reviewer<textarea required minLength={5} maxLength={600} rows={3} {...form.register("response")} /></label>}
      </div>
      {form.error && <p className="portal-error" role="alert">{form.error}</p>}
      {Object.entries(form.formState.errors).map(([field, issue]) =>
        <p className="portal-error" key={field}>{issue?.message}</p>)}
      <button className="shipping-button" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? "Submitting…" : infoRequired ? "Submit response" : "Submit application"}
      </button>
    </form>
  </Card>;
}

const documentCategories: ReadonlyArray<[TenantDocument["category"], string]> = [
  ["BUSINESS_PAN", "Business PAN card"], ["GST_CERTIFICATE", "GST certificate"],
  ["CIN", "CIN certificate"], ["BUSINESS_REGISTRATION", "Business registration certificate"],
  ["AADHAAR", "Masked Aadhaar (only if required)"], ["OTHER", "Other supporting document"],
];

function Documents({ detail, onSave }: { detail: ApplicationDetail; onSave: () => Promise<void> }) {
  const [category, setCategory] = useState<TenantDocument["category"]>("BUSINESS_PAN");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const maximumBytes = 10 * 1024 * 1024;
  const acceptedExtensions = new Set(["pdf", "doc", "docx"]);
  const acceptedMimeTypes = new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ]);
  const chooseFile = (candidate?: File) => {
    if (!candidate) return;
    const extension = candidate.name.split(".").pop()?.toLowerCase() ?? "";
    if (!acceptedExtensions.has(extension)) {
      setFile(undefined);
      setError("Choose a PDF, DOC, or DOCX document.");
      return;
    }
    if (candidate.size >= maximumBytes) {
      setFile(undefined);
      setError("Each document must be smaller than 10 MB.");
      return;
    }
    if (candidate.type && !acceptedMimeTypes.has(candidate.type)) {
      setFile(undefined);
      setError("This file type is not supported. Choose a PDF, DOC, or DOCX document.");
      return;
    }
    setError(undefined);
    setFile(candidate);
  };
  const upload = async () => {
    if (!file) {
      setError("Choose a PDF, DOC, or DOCX file.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await onboardingApi.uploadDocument(detail.tenant.id, category, file);
      setFile(undefined);
      await onSave();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The document could not be uploaded.");
    } finally {
      setBusy(false);
    }
  };
  const formatSize = (bytes: number) => bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(2)} MB`;

  return <Card title="Legal business documents">
    <div className="document-note">
      <span className="document-note-icon"><CheckCircle2 aria-hidden="true" /></span>
      <div><strong>Private and secure</strong><p>Your originals are encrypted and visible only to you and authorized administrators. Files are never made public or changed.</p></div>
    </div>
    {detail.documents.length > 0 && <div className="documents-submitted">
      <div className="documents-submitted-heading"><strong>Submitted documents</strong><span>{detail.documents.length} uploaded</span></div>
      <div className="document-list">
        {detail.documents.map((document) => <div className="document-file-row" key={document.id}>
          <span className="document-file-icon"><FileText aria-hidden="true" /></span>
          <div className="document-file-details">
            <strong>{documentCategories.find(([value]) => value === document.category)?.[1] ?? document.category}</strong>
            <span>{document.originalFilename} · {formatSize(document.byteSize)} · Uploaded {date(document.createdAt)}</span>
          </div>
          <a className="onboarding-link" href={onboardingApi.documentUrl(detail.tenant.id, document.id)}>View securely</a>
        </div>)}
      </div>
    </div>}
    <div className="document-upload-panel">
      <div className="document-upload-heading">
        <div><strong>Add a business document</strong><p>Select its category, then choose a file from your device or a mounted drive.</p></div>
        <span className="document-format-badge">PDF · DOC · DOCX</span>
      </div>
      <label className="document-category-field">Document category
        <select value={category} onChange={(event) => setCategory(event.target.value as TenantDocument["category"])}>
          {documentCategories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <input
        ref={input}
        className="document-file-input"
        type="file"
        accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(event) => { chooseFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}
      />
      <div
        className={`document-dropzone${dragging ? " is-dragging" : ""}`}
        onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
        onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}
        onClick={(event) => { if (!(event.target instanceof HTMLElement && event.target.closest("button"))) input.current?.click(); }}
        onKeyDown={(event) => { if ((event.key === "Enter" || event.key === " ") && event.target === event.currentTarget) { event.preventDefault(); input.current?.click(); } }}
        tabIndex={0}
      >
        <span className="document-dropzone-icon"><UploadCloud aria-hidden="true" /></span>
        <div><strong>Drop your document here</strong><p>or <button type="button" className="document-browse" onClick={() => input.current?.click()}><FolderOpen aria-hidden="true" /> Browse files</button> from your device or drive</p></div>
        <small>Maximum 10 MB per document</small>
      </div>
      {file && <div className="document-selected">
        <span className="document-file-icon"><FileText aria-hidden="true" /></span>
        <div className="document-file-details"><strong>{file.name}</strong><span>{formatSize(file.size)} · {documentCategories.find(([value]) => value === category)?.[1]}</span></div>
        <button type="button" className="document-remove" aria-label={`Remove ${file.name}`} onClick={() => { setFile(undefined); setError(undefined); }}><Trash2 aria-hidden="true" /></button>
      </div>}
      {error && <p className="portal-error" role="alert">{error}</p>}
      <div className="document-upload-actions"><span>Files are checked again securely on upload.</span><button className="shipping-button" type="button" disabled={busy || !file} onClick={() => { void upload(); }}>{busy ? "Uploading..." : "Upload document"}</button></div>
    </div>
  </Card>;
}

export function OwnerOnboarding({ id }: { id: string }) {
  const cache = useQueryClient();
  const key = ["businesses", "onboarding", id];
  const request = useQuery({ queryKey: key, queryFn: ({ signal }) => onboardingApi.owner(id, signal), gcTime: 0, refetchOnWindowFocus: true,
    retry: (failureCount, error) => failureCount < 2 && error instanceof ApiError && error.details.status >= 500,
    retryDelay: (attempt) => attempt * 500 });
  if (request.error) return <Failure failure={request.error} retry={() => { void request.refetch(); }} />;
  if (request.isPending) return <Loading text="Loading your application…" />;
  const { application, tenant, emailVerified, assignments } = request.data;
  const state = application?.state ?? "REGISTERED";
  if (state === "ACTIVE" && tenant.status === "ACTIVE") return <Navigate to="/app" replace />;
  const draft = tenant.status === "PENDING" && ["REGISTERED", "EMAIL_VERIFICATION", "REJECTED", "INFORMATION_REQUESTED"].includes(state);
  const next = {
    REGISTERED: "Add your business details and submit them for review.", EMAIL_VERIFICATION: "Verify your email before submitting.",
    PENDING_APPROVAL: "A platform administrator will review your application.", INFORMATION_REQUESTED: "Read the request and resubmit your details with a response.",
    REJECTED: "Read the decision and update your details before resubmitting.", ADMIN_APPROVED: "An administrator will assign a plan and services.",
    PLAN_ASSIGNED: "An administrator will assign courier services.", SERVICES_ASSIGNED: "An administrator will confirm the setup for payment.",
    PAYMENT_PENDING: "Your business remains pending until payment is verified.",
    ACTIVE: "Your business is active.",
  }[state];
  return <div className="onboarding-space">
    <Card title="Onboarding status">
      <dl className="onboarding-facts">
        <div><dt>Verification</dt><dd><span className="shipping-tag">{tenant.verificationStatus.replaceAll("_", " ")}</span></dd></div>
        <div><dt>Application</dt><dd><span className="shipping-tag">
          {!application && tenant.status === "ACTIVE" ? "Active · existing business" : states[state]}
        </span></dd></div>
        <div><dt>Email verification</dt><dd>{emailVerified ? "Verified" : <Link to="/verify-email">Verify email</Link>}</dd></div>
        <div><dt>Assigned plan</dt><dd>{application?.planName ?? "Awaiting assignment"}</dd></div>
        <div><dt>Courier services</dt><dd>{assignments.length ? assignments.map((assignment) =>
          `${assignment.provider.name}${assignment.provider.enabled ? "" : " (disabled)"}`).join(", ") : "Awaiting assignment"}</dd></div>
      </dl>
      {(application || tenant.status === "PENDING") && <p>{next}</p>}
      {state === "PAYMENT_PENDING" && <Link className="onboarding-link" to="/app/billing">Open subscription and billing</Link>}
      {application?.reviewNote && <div className="onboarding-note"><strong>Reviewer message</strong><p>{application.reviewNote}</p></div>}
    </Card>
    {draft && emailVerified && <Documents detail={request.data} onSave={() => cache.invalidateQueries({ queryKey: key })} />}
    {draft && emailVerified && <ApplicationForm key={application?.latest?.revision ?? 0} detail={request.data}
      onSave={() => cache.invalidateQueries({ queryKey: key })} />}
    {application?.latest && !draft && <Card title="Submitted details"><SubmissionDetails submission={application.latest} /></Card>}
    <History id={id} />
  </div>;
}
