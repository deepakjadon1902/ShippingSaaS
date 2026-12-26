import { z } from "zod";
import type { CourierEnvironment } from "../../generated/prisma/enums.js";
import { secrets, ProviderRegistry, type Secrets } from "./providers.js";
import { delhiveryTrackingAdapter, trackCourierTrackingAdapter } from "./adapters/tracking-providers.js";

const platformKey = z.string().min(1).max(256).regex(/^[\x21-\x7e]+$/);
const publicProviderSlugs = [
  ["trackcourier", "trackcourier"],
  ["india-post", "india-post"],
  ["shree-maruti", "shree-maruti"],
  ["dtdc", "dtdc"],
  ["blue-dart", "bluedart"],
] as const;

/**
 * Build the live adapter registry from deployment configuration.
 * Delhivery is always registered because its credentials are tenant-owned;
 * the TrackCourier family is registered only when the backend aggregator key exists.
 */
export function courierRegistry(environment: CourierEnvironment, source: NodeJS.ProcessEnv = process.env) {
  const adapters = [delhiveryTrackingAdapter(environment)];
  const platformSecrets = new Map<string, Secrets>();
  const configuredKey = source.TRACKCOURIER_API_KEY?.trim();
  const key = configuredKey && !["your_api_key", "your_api_key_here", "replace_me"].includes(configuredKey)
    ? platformKey.safeParse(configuredKey).data : undefined;
  if (key) {
    for (const [code, slug] of publicProviderSlugs) {
      adapters.push(trackCourierTrackingAdapter(environment, code, slug));
      platformSecrets.set(code, secrets.parse({ apiKey: key }));
    }
  }
  return { registry: new ProviderRegistry(adapters), platformSecrets };
}
