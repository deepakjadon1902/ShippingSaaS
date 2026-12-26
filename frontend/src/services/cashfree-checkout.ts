import type { Checkout, CheckoutResult } from "./billing-api";

type CashfreeMode = "sandbox" | "production";
type CashfreeSdk = (options: { mode: CashfreeMode }) => {
  checkout: (options: { paymentSessionId: string; redirectTarget: "_self" }) => Promise<unknown>;
};

let loading: Promise<CashfreeSdk> | undefined;

function loadCheckout() {
  const browser = window as Window & { Cashfree?: CashfreeSdk };
  if (browser.Cashfree) return Promise.resolve(browser.Cashfree);
  loading ??= new Promise<CashfreeSdk>((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(fail, 12_000);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error("Cashfree Checkout could not load. You can resume this checkout."));
    }
    script.async = true;
    script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
    script.onerror = fail;
    script.onload = () => {
      if (!browser.Cashfree) { fail(); return; }
      window.clearTimeout(timer);
      resolve(browser.Cashfree);
    };
    document.head.append(script);
  }).finally(() => { loading = undefined; });
  return loading;
}

export async function openCashfree(checkout: Checkout, signal: AbortSignal, completed: (result: CheckoutResult) => void,
  dismiss: () => void, fail: () => void) {
  if (!checkout.launch) return;
  const Cashfree = await loadCheckout();
  if (signal.aborted) return;
  try {
    await Cashfree({ mode: checkout.launch.mode === "live" ? "production" : "sandbox" }).checkout({
      paymentSessionId: checkout.launch.paymentSessionId,
      redirectTarget: "_self",
    });
    if (!signal.aborted) completed({ cashfree_order_id: checkout.launch.orderId });
  } catch (error) {
    if (!signal.aborted) (error instanceof Error && error.message === "closed" ? dismiss : fail)();
  }
  signal.addEventListener("abort", dismiss, { once: true });
}
