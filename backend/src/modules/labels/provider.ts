import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { checkServerIdentity } from "node:tls";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import type { CourierRuntime } from "../shipments/credentials.js";
import type { ProviderAdapter, Secrets, TrackingReference } from "../shipments/providers.js";
import { courierCall } from "../shipments/telemetry.js";
import type { CourierEnvironment } from "../../generated/prisma/enums.js";
import { labelMediaType, maxLabelBytes } from "./storage.js";

export type LabelProviderOperation = "GENERATE" | "LOOKUP";
const privateAddresses = new BlockList();
const blockedRanges: readonly [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
for (const [network, prefix] of blockedRanges) privateAddresses.addSubnet(network, prefix, "ipv4");
export const publicLabelAddress = (address: string) => isIP(address) === 4 && !privateAddresses.check(address, "ipv4");
const unsafeUrl = () => new ApiError(422, "UNSAFE_PROVIDER_URL", "The courier label URL is unavailable.");
const invalidResponse = () => new ApiError(422, "INVALID_PROVIDER_PDF", "The courier did not return a valid label document.");
const temporarilyUnavailable = () => new ApiError(503, "PROVIDER_TEMPORARY", "The courier label could not be retrieved.");

export function trustedLabelUrl(value: string, hosts: readonly string[]) {
  try {
    const url = new URL(value);
    if (value.length > 2048 || url.protocol !== "https:" || url.port || url.username || url.password ||
      url.hash || isIP(url.hostname) || !/^[a-z0-9.-]+$/.test(url.hostname) || !hosts.includes(url.hostname)) throw unsafeUrl();
    return url;
  } catch { throw unsafeUrl(); }
}

async function fetchLabelPdf(value: string, hosts: readonly string[], signal: AbortSignal) {
  const url = trustedLabelUrl(value, hosts);
  const answers = await lookup(url.hostname, { family: 4, all: true }).catch(() => { throw temporarilyUnavailable(); });
  const destination = answers[0];
  if (!destination || answers.some(({ address }) => !publicLabelAddress(address))) throw unsafeUrl();
  signal.throwIfAborted();
  return new Promise<Buffer>((resolve, reject) => {
    const outgoing = request({ hostname: destination.address, servername: url.hostname, path: url.pathname + url.search, method: "GET",
      agent: false, signal, rejectUnauthorized: true, maxHeaderSize: 8192,
      checkServerIdentity: (_host, certificate) => checkServerIdentity(url.hostname, certificate),
      headers: { Host: url.hostname, Accept: labelMediaType, "Accept-Encoding": "identity" } }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) { response.destroy(); reject(unsafeUrl()); return; }
      if (status === 429 || status >= 500) { response.destroy(); reject(temporarilyUnavailable()); return; }
      const length = response.headers["content-length"];
      if (status !== 200 || response.headers["content-encoding"] ||
        response.headers["content-type"]?.split(";")[0]?.trim() !== labelMediaType ||
        (length && (!/^\d+$/.test(length) || Number(length) > maxLabelBytes))) {
        response.destroy();
        reject(invalidResponse());
        return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxLabelBytes) { response.destroy(); reject(invalidResponse()); return; }
        chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", () => reject(temporarilyUnavailable()));
      response.on("aborted", () => reject(temporarilyUnavailable()));
    });
    outgoing.on("error", () => reject(temporarilyUnavailable()));
    outgoing.end();
  });
}

const base = z.object({ mediaType: z.literal(labelMediaType), filename: z.string().max(128).optional(),
  providerLabelRef: z.string().max(128).optional(), expiresAt: z.iso.datetime({ offset: true }).max(40).optional() });
const artifact = z.discriminatedUnion("source", [
  base.extend({ source: z.literal("BYTES"), bytes: z.instanceof(Uint8Array) }),
  base.extend({ source: z.literal("HTTPS"), url: z.string().max(2048) }),
]);

export async function getOfficialLabel(adapter: ProviderAdapter, operation: LabelProviderOperation, subject: TrackingReference,
  secrets: Secrets, environment: CourierEnvironment, reference: string, runtime: CourierRuntime) {
  return courierCall(runtime, adapter, operation === "LOOKUP" ? "LABEL_LOOKUP" : "LABEL_RETRIEVAL", reference, async (signal) => {
    const method = operation === "LOOKUP" ? adapter.findLabel : adapter.label;
    if (!method) throw invalidResponse();
    const result = artifact.safeParse(await method.call(adapter, subject, { secrets, environment, signal, reference, requestId: reference }));
    if (!result.success) throw invalidResponse();
    const output = result.data;
    const expiresAt = output.expiresAt ? new Date(output.expiresAt) : null;
    if (expiresAt && !(expiresAt > new Date())) throw new ApiError(422, "PROVIDER_LABEL_EXPIRED", "The provider label has expired.");
    const bytes = output.source === "BYTES" ? output.bytes : await fetchLabelPdf(output.url, adapter.labelDownloadHosts ?? [], signal);
    const clean = (value: string | undefined) => value && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) && !value.includes("..") &&
      !Object.values(secrets).some((secret) => value.toLowerCase().includes(secret.toLowerCase())) ? value : undefined;
    return { bytes, expiresAt, originalFilename: clean(output.filename), providerLabelRef: clean(output.providerLabelRef),
      metadata: { adapterVersion: adapter.version, source: output.source } };
  });
}
