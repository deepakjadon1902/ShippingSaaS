export function normalizeApiBase(raw: string | undefined, requireHttps: boolean) {
  if (!raw) return "";

  try {
    const url = new URL(raw);
    if (
      !(requireHttps ? url.protocol === "https:" : ["https:", "http:"].includes(url.protocol)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/"
    ) {
      throw new Error();
    }
    return url.origin;
  } catch {
    throw new Error("VITE_API_BASE_URL must be an API origin without credentials, a path, or query parameters.");
  }
}
