import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ConfigurationError } from "../../config/env.js";
import { ApiError } from "../../middleware/errors.js";

export const labelMediaType = "application/pdf";
export const maxLabelBytes = 512 * 1024;
type Binding = { tenantId: string; labelId: string };
const aad = ({ tenantId, labelId }: Binding, keyId: string) => Buffer.from(JSON.stringify(["shipping-label-v1", tenantId, labelId, keyId]));

export class LabelVault {
  constructor(readonly current: { id: string; key: Buffer }, private readonly previous?: { id: string; key: Buffer }) {}

  seal(binding: Binding, data: Uint8Array, originalFilename?: string) {
    if (!data.byteLength || data.byteLength > maxLabelBytes) throw new ApiError(422, "LABEL_SIZE", "The label exceeds the document size limit.");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.current.key, iv);
    cipher.setAAD(aad(binding, this.current.id));
    const name = Buffer.from(originalFilename ?? "", "utf8");
    if (name.length > 512) throw new ApiError(422, "INVALID_PROVIDER_PDF", "The label's filename exceeded the metadata limit.");
    const size = Buffer.alloc(2);
    size.writeUInt16BE(name.length);
    const encrypted = Buffer.concat([cipher.update(size), cipher.update(name), cipher.update(data), cipher.final()]);
    return { ...binding, keyId: this.current.id, ciphertext: Buffer.concat([iv, cipher.getAuthTag(), encrypted]) };
  }

  open(asset: Binding & { keyId: string; ciphertext: Uint8Array }) {
    try {
      const key = asset.keyId === this.current.id ? this.current.key : asset.keyId === this.previous?.id ? this.previous.key : undefined;
      const body = asset.ciphertext;
      if (!key || body.byteLength <= 30 || body.byteLength > maxLabelBytes + 542) throw new Error("Invalid label envelope");
      const decipher = createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
      decipher.setAAD(aad(asset, asset.keyId));
      decipher.setAuthTag(body.subarray(12, 28));
      const plaintext = Buffer.concat([decipher.update(body.subarray(28)), decipher.final()]);
      const nameLength = plaintext.readUInt16BE();
      const bytes = plaintext.subarray(2 + nameLength);
      if (nameLength > 512 || !bytes.length || bytes.length > maxLabelBytes) throw new Error("Invalid label plaintext");
      return bytes;
    } catch {
      throw new ApiError(503, "LABEL_STORAGE_FAILURE", "The stored label could not be opened.");
    }
  }
}

export function labelVault(env: NodeJS.ProcessEnv) {
  const { LABEL_ENCRYPTION_KEY_ID: id, LABEL_ENCRYPTION_KEY: key, LABEL_PREVIOUS_KEY_ID: oldId, LABEL_PREVIOUS_KEY: oldKey } = env;
  if (![id, key, oldId, oldKey].some(Boolean)) return undefined;
  const validId = (value?: string) => !!value && /^[A-Za-z0-9_-]{1,32}$/.test(value);
  const validKey = (value?: string) => !!value && /^[0-9a-f]{64}$/i.test(value);
  if (!validId(id) || !validKey(key) || ((oldId || oldKey) && (!validId(oldId) || !validKey(oldKey) || oldId === id))) {
    throw new ConfigurationError("Invalid label storage encryption configuration.");
  }
  return new LabelVault({ id: id!, key: Buffer.from(key!, "hex") }, oldId && oldKey ? { id: oldId, key: Buffer.from(oldKey, "hex") } : undefined);
}
