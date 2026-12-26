import ImageKit, { toFile } from "@imagekit/nodejs";
import { ApiError } from "../../middleware/errors.js";

const defaultUrlEndpoint = "https://ik.imagekit.io/6ltvjfk14k";
const maxImageBytes = 5 * 1024 * 1024;

type ImageKitUpload = {
  fileId: string;
  filePath: string;
};

function cleanFilename(value: string) {
  const raw = value.split(/[\\/]/).at(-1) ?? "";
  const filename = raw.replace(/[^A-Za-z0-9._-]/g, "_").trim();
  if (!filename || filename.length > 160 || filename === "." || filename === "..") {
    throw new ApiError(422, "INVALID_IMAGE", "Choose a valid image file.");
  }
  return filename;
}

function svgIsSafe(bytes: Buffer) {
  const source = bytes.toString("utf8", 0, Math.min(bytes.length, 2 * 1024 * 1024));
  return /^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(source) &&
    !/<\s*script\b|\bon[a-z]+\s*=|javascript:|<\s*foreignObject\b|<!ENTITY/i.test(source);
}

export function validateImageBytes(bytes: Buffer, filename: string, mimeType: string) {
  if (!bytes.length || bytes.length > maxImageBytes) {
    throw new ApiError(413, "IMAGE_SIZE_LIMIT", "The logo must be 5 MB or smaller.");
  }
  const safeFilename = cleanFilename(filename);
  const extension = safeFilename.toLowerCase().split(".").at(-1);
  const expected = new Map([
    ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
    ["webp", "image/webp"], ["svg", "image/svg+xml"],
  ]);
  const expectedMime = extension ? expected.get(extension) : undefined;
  if (!extension || !expectedMime || mimeType.toLowerCase().split(";")[0] !== expectedMime) {
    throw new ApiError(422, "INVALID_IMAGE", "Only PNG, JPEG, WebP, or safe SVG logos are supported.");
  }
  const signature = extension === "png" && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    ["jpg", "jpeg"].includes(extension) && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    extension === "webp" && bytes.subarray(0, 4).equals(Buffer.from("RIFF")) && bytes.subarray(8, 12).equals(Buffer.from("WEBP")) ||
    extension === "svg" && svgIsSafe(bytes);
  if (!signature) throw new ApiError(422, "INVALID_IMAGE", "The image signature does not match its file type.");
  return { filename: safeFilename, extension, mimeType: expectedMime };
}

export class ImageKitAssets {
  private readonly client: ImageKit;

  constructor(
    private readonly config: { urlEndpoint: string; privateKey: string; publicKey?: string },
  ) {
    this.client = new ImageKit({ privateKey: config.privateKey });
  }

  async uploadPrivate(bytes: Buffer, filename: string, mimeType: string, folder: string, tags: string[]): Promise<ImageKitUpload> {
    const response = await this.client.files.upload({
      file: await toFile(bytes, filename, { type: mimeType }),
      fileName: filename,
      folder,
      isPrivateFile: true,
      useUniqueFileName: true,
      tags,
    });
    if (!response.fileId || !response.filePath) throw new Error("ImageKit did not return asset metadata.");
    return { fileId: response.fileId, filePath: response.filePath };
  }

  privateUrl(path: string, options: { webp?: boolean; width?: number; height?: number; expiresIn?: number } = {}) {
    return this.client.helper.buildSrc({
      urlEndpoint: this.config.urlEndpoint,
      src: path,
      transformation: options.webp ? [{ width: options.width ?? 640, height: options.height ?? 640, crop: "maintain_ratio", quality: 82, format: "webp" }] : undefined,
      signed: true,
      expiresIn: options.expiresIn ?? 900,
    });
  }

  webpUrl(path: string, width = 640, height = 640, expiresIn = 900) {
    return this.privateUrl(path, { webp: true, width, height, expiresIn });
  }

  async delete(fileId: string) {
    await this.client.files.delete(fileId);
  }
}

export function imageKitFromEnv(source: NodeJS.ProcessEnv) {
  const privateKey = source.IMAGEKIT_PRIVATE_KEY?.trim();
  if (!privateKey) return undefined;
  const urlEndpoint = source.IMAGEKIT_URL_ENDPOINT?.trim() || defaultUrlEndpoint;
  let endpoint: URL;
  try {
    endpoint = new URL(urlEndpoint);
  } catch {
    throw new Error("IMAGEKIT_URL_ENDPOINT must be a valid HTTPS URL.");
  }
  if (endpoint.protocol !== "https:" || endpoint.search || endpoint.hash) {
    throw new Error("IMAGEKIT_URL_ENDPOINT must be an HTTPS origin without query parameters.");
  }
  return new ImageKitAssets({ urlEndpoint: endpoint.toString().replace(/\/$/, ""), privateKey, publicKey: source.IMAGEKIT_PUBLIC_KEY?.trim() || undefined });
}

export { maxImageBytes };
