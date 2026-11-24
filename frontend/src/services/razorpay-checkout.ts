import type { Checkout, CheckoutResult } from "./billing-api";

interface Options {
  key: string;
  order_id: string;
  name: string;
  description: string;
  amount: number;
  currency: string;
  handler: (result: CheckoutResult) => void;
  modal: { ondismiss: () => void };
}
type CheckoutSdk = new (options: Options) => { on: (event: "payment.failed", handler: () => void) => void; open: () => void; close?: () => void };
let loading: Promise<CheckoutSdk> | undefined;

function loadCheckout() {
  const browser = window as Window & { Razorpay?: CheckoutSdk };
  if (browser.Razorpay) return Promise.resolve(browser.Razorpay);
  loading ??= new Promise<CheckoutSdk>((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(fail, 12_000);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error("Razorpay Checkout could not load. You can resume this checkout."));
    }
    script.async = true;
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onerror = fail;
    script.onload = () => {
      if (!browser.Razorpay) { fail(); return; }
      window.clearTimeout(timer);
      resolve(browser.Razorpay);
    };
    document.head.append(script);
  }).finally(() => { loading = undefined; });
  return loading;
}

export async function openRazorpay(checkout: Checkout, signal: AbortSignal, handler: Options["handler"], dismiss: () => void, fail: () => void) {
  if (!checkout.launch) return;
  const Razorpay = await loadCheckout();
  if (signal.aborted) return;
  const instance = new Razorpay({ key: checkout.launch.key, order_id: checkout.launch.orderId, amount: checkout.amount,
    currency: checkout.currency, name: "BrajMart Shipping", description: `${checkout.planName} subscription`,
    handler: (result) => { signal.removeEventListener("abort", close); if (!signal.aborted) handler(result); },
    modal: { ondismiss: () => { signal.removeEventListener("abort", close); if (!signal.aborted) dismiss(); } } });
  function close() { instance.close?.(); }
  signal.addEventListener("abort", close, { once: true });
  instance.on("payment.failed", () => { if (!signal.aborted) fail(); });
  try { instance.open(); } catch (error) { signal.removeEventListener("abort", close); throw error; }
}
