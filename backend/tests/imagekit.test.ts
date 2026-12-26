import { strict as assert } from "node:assert";
import { test } from "node:test";
import { ImageKitAssets, imageKitFromEnv, validateImageBytes } from "../src/modules/media/imagekit.js";

test("ImageKit configuration stays disabled until a private key is configured", () => {
  assert.equal(imageKitFromEnv({}), undefined);
  const configured = imageKitFromEnv({ IMAGEKIT_PRIVATE_KEY: "test-private-key", IMAGEKIT_URL_ENDPOINT: "https://ik.imagekit.io/6ltvjfk14k" });
  assert.ok(configured);
});

test("logo validation checks MIME type and actual image signatures", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(validateImageBytes(png, "company.png", "image/png"), { filename: "company.png", extension: "png", mimeType: "image/png" });
  assert.throws(() => validateImageBytes(Buffer.from("not-an-image"), "company.png", "image/png"));
  assert.throws(() => validateImageBytes(Buffer.from("<svg><script>alert(1)</script></svg>"), "company.svg", "image/svg+xml"));
});

test("private logo URLs are signed and request WebP delivery", () => {
  const media = new ImageKitAssets({ urlEndpoint: "https://ik.imagekit.io/6ltvjfk14k", privateKey: "test-private-key" });
  const url = media.webpUrl("/private/tenants/tenant-a/branding/logo.png");
  assert.match(url, /^https:\/\/ik\.imagekit\.io\/6ltvjfk14k\//);
  assert.match(url, /ik-s=/);
  assert.match(url, /f-webp|format-webp/);
});
