import { ProviderFault } from "../providers.js";

const maxJsonBytes = 256 * 1024;

export async function courierJson(response: Response): Promise<unknown> {
  if (!response.body || !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderFault("INVALID_RESPONSE");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxJsonBytes) throw new ProviderFault("INVALID_RESPONSE");
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
  } catch {
    await reader.cancel().catch(() => {});
    throw new ProviderFault("INVALID_RESPONSE");
  } finally { reader.releaseLock(); }
}

export function retryAfter(value: string | null, now = Date.now()) {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isSafeInteger(seconds) && seconds > 0 ? Math.min(3600, seconds) : undefined;
}
