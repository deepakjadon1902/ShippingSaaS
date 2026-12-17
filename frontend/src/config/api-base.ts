export function normalizeApiBase(raw: string | undefined, requireHttps: boolean) {
  if (!raw && !requireHttps) return "";

  try {
    if (!raw) throw new Error();
    const url = new URL(raw);
    const hostname = url.hostname.replace(/\.$/, "");
    const loopback = hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "[::1]" || /^127\./.test(hostname);
    if (
      !(requireHttps ? url.protocol === "https:" && !loopback : ["https:", "http:"].includes(url.protocol)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/"
    ) {
      throw new Error();
    }
    return url.origin;
  } catch {
    throw new Error("VITE_API_BASE_URL must be an API origin without credentials, a path, or query parameters. Hosted builds require a non-loopback HTTPS origin.");
  }
}
