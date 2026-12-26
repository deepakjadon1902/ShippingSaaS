import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ConfigurationError } from "../../config/env.js";
import { ApiError } from "../../middleware/errors.js";

export const maxDocumentBytes = 10 * 1024 * 1024 - 1;
type Binding = { tenantId: string; documentId: string };
const aad = ({ tenantId, documentId }: Binding, keyId: string) =>
  Buffer.from(JSON.stringify(["tenant-document-v1", tenantId, documentId, keyId]));

export class DocumentVault {
  constructor(readonly current: { id: string; key: Buffer }, private readonly previous?: { id: string; key: Buffer }) {}

  seal(binding: Binding, data: Uint8Array) {
    if (!data.byteLength || data.byteLength > maxDocumentBytes) {
      throw new ApiError(413, "DOCUMENT_SIZE_LIMIT", "Each document must be smaller than 10 MB.");
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.current.key, iv);
    cipher.setAAD(aad(binding, this.current.id));
    return {
      ...binding,
      keyId: this.current.id,
      ciphertext: Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]),
    };
  }

  open(asset: Binding & { keyId: string; ciphertext: Uint8Array }) {
    try {
      const key = asset.keyId === this.current.id ? this.current.key
        : asset.keyId === this.previous?.id ? this.previous.key : undefined;
      const body = Buffer.from(asset.ciphertext);
      if (!key || body.byteLength <= 28 || body.byteLength > maxDocumentBytes + 28) throw new Error("Invalid document envelope");
      const decipher = createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
      decipher.setAAD(aad(asset, asset.keyId));
      decipher.setAuthTag(body.subarray(body.length - 16));
      const bytes = Buffer.concat([decipher.update(body.subarray(12, body.length - 16)), decipher.final()]);
      if (!bytes.length || bytes.length > maxDocumentBytes) throw new Error("Invalid document plaintext");
      return bytes;
    } catch {
      throw new ApiError(503, "DOCUMENT_STORAGE_FAILURE", "The document could not be opened.");
    }
  }
}

export function documentVault(env: NodeJS.ProcessEnv) {
  const { DOCUMENT_ENCRYPTION_KEY_ID: id, DOCUMENT_ENCRYPTION_KEY: key,
    DOCUMENT_PREVIOUS_KEY_ID: oldId, DOCUMENT_PREVIOUS_KEY: oldKey } = env;
  if (![id, key, oldId, oldKey].some(Boolean)) return undefined;
  const validId = (value?: string) => !!value && /^[A-Za-z0-9_-]{1,32}$/.test(value);
  const validKey = (value?: string) => !!value && /^[0-9a-f]{64}$/i.test(value);
  if (!validId(id) || !validKey(key) || ((oldId || oldKey) &&
    (!validId(oldId) || !validKey(oldKey) || oldId === id))) {
    throw new ConfigurationError("Invalid legal document encryption configuration.");
  }
  return new DocumentVault({ id: id!, key: Buffer.from(key!, "hex") },
    oldId && oldKey ? { id: oldId, key: Buffer.from(oldKey, "hex") } : undefined);
}
