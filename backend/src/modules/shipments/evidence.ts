import { CourierCapabilityKind, type CourierEnvironment } from "../../generated/prisma/enums.js";

export const evidenceKinds = [...Object.values(CourierCapabilityKind), "AWB"] as const;
type EvidenceKind = (typeof evidenceKinds)[number];

type Evidence = {
  source: string;
  version?: string;
  implementation?: "ADAPTER" | "CONTRACT_COMPONENT";
  contractTest?: "SIMULATED_PASS" | "FAIL";
  sandbox?: string;
  liveAccount?: string;
  liveEnabled?: boolean;
};

type Entry = {
  documentation: string;
  authentication: string;
  blocker: string;
  capabilities: Partial<Record<EvidenceKind, Evidence>>;
};

const delhivery = "https://one.delhivery.com/developer-portal/documents/b2c/";
const shadowfax = "https://developer.shadowfax.in/docs/api/forward-logistics";
const blueDart = "https://developer.dhl.com/api-reference/";
const trackCourier = "https://api.trackcourier.io/docs";
const documented = (source: string): Evidence => ({ source });

const catalog: Readonly<Record<string, Entry>> = {
  delhivery: {
    documentation: delhivery, authentication: "Separate account tokens for staging and production",
    blocker: "Requires approved Delhivery One credentials, product and warehouse scope, and contract verification.",
    capabilities: {
      SERVICEABILITY: documented(delhivery), RATES: documented(delhivery), SHIPMENT_BOOKING: documented(delhivery), AWB: documented(delhivery),
      PICKUP: documented(delhivery), CANCELLATION: documented(delhivery), LABEL_RETRIEVAL: documented(delhivery), WEBHOOKS: documented(delhivery),
      TRACKING: { source: "https://one.delhivery.com/developer-portal/document/b2c/detail/order-tracking", version: "b2c-track-v1",
        implementation: "ADAPTER", contractTest: "SIMULATED_PASS", sandbox: "B2C response parser and request contract" },
    },
  },
  dtdc: {
    documentation: "https://www.dtdc.com/b2b-enterprise/", authentication: "Partner contract required",
    blocker: "Direct DTDC API remains contract-only; TrackCourier-backed polling is available when its supported carrier slug and backend key are configured.",
    capabilities: { TRACKING: { source: trackCourier, version: "trackcourier-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS",
      sandbox: "TrackCourier normalized tracking source" } },
  },
  "shree-maruti": {
    documentation: "https://shreemaruti.com/faqs/", authentication: "Partner contract required",
    blocker: "Direct API remains contract-only; tracking is available through TrackCourier when its carrier slug is enabled. Direct credentials still require the contracted API specification.",
    capabilities: { TRACKING: { source: trackCourier, version: "trackcourier-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS",
      sandbox: "TrackCourier normalized tracking source" } },
  },
  ekart: {
    documentation: "https://www.ekartlogistics.in/faq", authentication: "Onboarding contract required",
    blocker: "Requires Ekart onboarding, the shared API specification and test credentials.", capabilities: {},
  },
  shadowfax: {
    documentation: shadowfax, authentication: "Forward static token or OAuth2 client credentials. Local adapter implements static token.",
    blocker: "Requires approved forward-product credentials and account contract verification. Callback authentication needs account evidence.",
    capabilities: {
      SERVICEABILITY: documented("https://developer.shadowfax.in/docs/reference/serviceability"),
      RATES: { source: `${shadowfax}/rate-calculator`, version: "forward-token-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS" },
      TRACKING: { source: `${shadowfax}/tracking`, version: "forward-token-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS" },
      SHIPMENT_BOOKING: { source: `${shadowfax}/orders`, version: "forward-create-v3", implementation: "CONTRACT_COMPONENT", contractTest: "SIMULATED_PASS" },
      AWB: documented(shadowfax), CANCELLATION: documented(shadowfax),
      LABEL_RETRIEVAL: documented(shadowfax), WEBHOOKS: documented("https://developer.shadowfax.in/docs/forward-logistics/order-lifecycle"),
    },
  },
  "blue-dart": {
    documentation: `${blueDart}shipment-tracking-dhl-ecommerce-india-blue-dart`, authentication: "Approved developer application, gateway JWT and Blue Dart account identifiers",
    blocker: "Requires an approved Blue Dart application, environment credentials and account-specific response specimens.",
    capabilities: {
      TRACKING: { source: trackCourier, version: "trackcourier-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS",
        sandbox: "TrackCourier normalized tracking source" },
      SHIPMENT_BOOKING: documented(`${blueDart}waybill-dhl-ecommerce-india-blue-dart?lang=th`),
      AWB: documented(`${blueDart}waybill-dhl-ecommerce-india-blue-dart?lang=th`),
      PICKUP: documented(`${blueDart}registration-pickup-dhl-ecommerce-india-blue-dart?lang=zh-hans`),
    },
  },
  "india-post": {
    documentation: "https://www.indiapost.gov.in/speedpost/faqs", authentication: "Bulk-account contract required",
    blocker: "Direct India Post integration remains contract-only; tracking is available through TrackCourier when its carrier slug is enabled. Direct credentials still require the bulk API pack.",
    capabilities: { TRACKING: { source: trackCourier, version: "trackcourier-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS",
      sandbox: "TrackCourier normalized tracking source" } },
  },
  trackcourier: {
    documentation: trackCourier, authentication: "API key for polling and a separate HMAC secret for callbacks",
    blocker: "Requires vendor approval, quota terms, authorized test access and an explicit carrier-to-aggregator shipment binding.",
    capabilities: {
      TRACKING: { source: trackCourier, version: "trackcourier-v1", implementation: "ADAPTER", contractTest: "SIMULATED_PASS",
        sandbox: "TrackCourier normalized tracking source" },
      WEBHOOKS: { source: `${trackCourier}#webhook-security`, version: "payload-v2", implementation: "CONTRACT_COMPONENT", contractTest: "SIMULATED_PASS" },
    },
  },
};

export function catalogEvidence(code: string) {
  return Object.hasOwn(catalog, code) ? catalog[code] : undefined;
}

export function permitsContract(code: string, kind: EvidenceKind, version: string, environment: CourierEnvironment) {
  const proof = catalogEvidence(code)?.capabilities[kind];
  return !!(proof?.source && proof.version === version && proof.implementation === "ADAPTER" && proof.contractTest === "SIMULATED_PASS" &&
    proof.sandbox && (environment === "SANDBOX" || (proof.liveAccount && proof.liveEnabled)));
}

export function capabilityEvidence(code: string) {
  const entry = catalogEvidence(code);
  if (!entry) return [];
  return evidenceKinds.map((kind) => {
    const proof = entry.capabilities[kind];
    return {
      kind, documented: Boolean(proof?.source), source: proof?.source ?? null, implementation: proof?.implementation ?? null,
      contractTest: proof?.contractTest ?? null, sandboxVerified: Boolean(proof?.sandbox), liveAccountVerified: Boolean(proof?.liveAccount),
      liveEnabled: !!(proof?.version && permitsContract(code, kind, proof.version, "LIVE")),
      reason: code === "trackcourier" && kind !== "TRACKING" && kind !== "WEBHOOKS" ? "OUTSIDE_PROVIDER_SCOPE" :
        !proof ? "CONTRACT_UNAVAILABLE" : proof.implementation !== "ADAPTER" ? "ADAPTER_INCOMPLETE" :
          proof.contractTest !== "SIMULATED_PASS" ? "CONTRACT_TEST_REQUIRED" : !proof.sandbox ? "SANDBOX_REQUIRED" :
            !proof.liveAccount ? "LIVE_ACCOUNT_REQUIRED" : !proof.liveEnabled ? "LIVE_DISABLED" : null,
    };
  });
}
