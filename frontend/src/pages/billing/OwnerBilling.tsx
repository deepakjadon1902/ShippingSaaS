import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { useEffect, useRef, useState } from "react";
import { billingApi, type BillingSummary, type Checkout, type CheckoutSelection } from "@/services/billing-api";
import { openCashfree } from "@/services/cashfree-checkout";
import { errorMessage } from "../auth/forms";
import { activeQuery } from "../business/shared";
import { Card, date, Failure, Loading } from "../onboarding/common";
import { BillingRecords, InvoiceHistory, label, money, SubscriptionDetails, SubscriptionHistory } from "./Records";

function ChoosePlan({ detail, launch, saving }: { detail: BillingSummary; launch: (input: CheckoutSelection) => void; saving: boolean }) {
  const [choice, setChoice] = useState("");
  const options = detail.options.flatMap((plan) => ([
    { plan, interval: "MONTHLY" as const, amount: plan.monthlyAmount },
    { plan, interval: "THREE_MONTH" as const, amount: plan.threeMonthAmount },
    { plan, interval: "SIX_MONTH" as const, amount: plan.sixMonthAmount },
    { plan, interval: "ANNUAL" as const, amount: plan.annualAmount },
  ])).filter((entry) => entry.amount !== null).map((entry) => ({ ...entry, value: `${entry.plan.id}:${entry.interval}` }));
  const selected = options.find((entry) => entry.value === choice) ?? options[0];
  if (!selected) return <p>There are no billable plans available for this business.</p>;
  return <form className="onboarding-form" onSubmit={(event) => {
    event.preventDefault();
    launch({ planId: selected.plan.id, interval: selected.interval, planRevision: selected.plan.billingRevision });
  }}>
    <label htmlFor="billing-term">Plan and billing interval</label>
    <select id="billing-term" value={selected.value} onChange={(event) => setChoice(event.target.value)}>
      {options.map(({ plan, interval, amount, value }) => <option key={value} value={value}>
        {plan.name} · {label(interval)} · {money(amount ?? 0)}
      </option>)}
    </select>
    <p>{selected.plan.description} {selected.plan.serviceLimit} courier slots.</p>
    {!!selected.plan.billingFeatures?.length && <ul>{selected.plan.billingFeatures.map((feature, index) => <li key={`${index}-${feature}`}>{feature}</li>)}</ul>}
    <button className="shipping-button" disabled={saving}>{saving ? "Preparing checkout…" : selected.amount === 0 ? "Activate free plan" : "Continue to Cashfree"}</button>
  </form>;
}

export function OwnerBilling({ id }: { id: string }) {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [feedback, setFeedback] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const mountedCheckoutKeys = useRef(new Map<string, string>());
  const checkoutSession = useRef<AbortController>(null);
  const returnToPlatform = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    checkoutSession.current = controller;
    return () => controller.abort();
  }, []);
  const key = ["businesses", "billing", id] as const;
  const query = useQuery({ queryKey: key, gcTime: 0, queryFn: ({ signal }) => billingApi.summary(id, signal),
    refetchInterval: (query) => query.state.data?.pending ? 5_000 : false });
  const activated = query.data?.subscription?.state === "ACTIVE";
  const paidCheckout = query.data?.current?.id;
  const pendingState = query.data?.pending?.state;
  const pending = query.data?.pending;
  const needsReview = query.data?.needsReview;
  const loaded = Boolean(query.data);
  useEffect(() => {
    if (!loaded) return;
    const keys = ["payments", "invoices", "history"];
    for (const suffix of keys) void cache.invalidateQueries({ queryKey: ["businesses", "billing", id, suffix] });
    if (paidCheckout) void cache.invalidateQueries({ queryKey: activeQuery });
  }, [paidCheckout, pendingState, loaded, cache, id]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("cashfree") === "1") returnToPlatform.current = true;
  }, []);
  useEffect(() => {
    if (returnToPlatform.current && activated && !pending) {
      returnToPlatform.current = false;
      void navigate("/app", { replace: true });
    }
  }, [activated, navigate, pending]);

  const cancel = useMutation({ mutationFn: () => billingApi.cancel(id), onSuccess: async () => {
    setConfirmCancel(false);
    await cache.invalidateQueries({ queryKey: key });
  } });
  const refresh = async () => { await cache.invalidateQueries({ queryKey: key }); };

  async function launch(checkout: Checkout) {
    const signal = checkoutSession.current?.signal;
    if (!signal || signal.aborted) return;
    if (checkout.state === "PAID") {
      returnToPlatform.current = true;
      await refresh();
      return;
    }
    if (!checkout.launch) {
      setFeedback("The checkout is waiting for provider confirmation. Refresh to see its latest status.");
      await refresh();
      return;
    }
    setBusy(true);
    setFeedback(undefined);
    try {
      await openCashfree(checkout, signal, (result) => {
        setFeedback("Payment submitted. Waiting for verified confirmation.");
        void billingApi.confirm(id, checkout.id, result).then(async () => {
          returnToPlatform.current = true;
          await refresh();
        }).catch((error: unknown) => setFeedback(errorMessage(error)))
          .finally(() => setBusy(false));
      }, () => {
        setBusy(false);
        setFeedback("Checkout closed. You can resume the same order if payment is still due.");
        void refresh();
      }, () => {
        setFeedback("Cashfree reported a failed attempt. Check the verified status before retrying.");
        void refresh();
      });
    } catch (error) {
      if (!signal.aborted) {
        setBusy(false);
        setFeedback(errorMessage(error));
      }
    }
  }

  const start = useMutation({ mutationFn: (input: CheckoutSelection) => {
    const selection = `${input.planId}:${input.interval}:${input.planRevision}`;
    const requestId = mountedCheckoutKeys.current.get(selection) ?? crypto.randomUUID();
    mountedCheckoutKeys.current.set(selection, requestId);
    return billingApi.checkout(id, input, requestId);
  }, onSuccess: async (checkout) => { void refresh(); await launch(checkout); } });

  if (query.error) return <Failure failure={query.error} retry={() => { void query.refetch(); }} />;
  if (query.isPending) return <Loading text="Loading your subscription…" />;
  const { providerMode, subscription } = query.data;
  const waitingForWindow = subscription?.renewalOpensAt && new Date(subscription.renewalOpensAt) > new Date();
  const checkoutDescription = pending?.state === "FAILED" ? "Payment failed. You can retry using the same checkout." :
    pending?.state === "CONFIRMING" ? "Payment confirmation pending." : pending?.state === "CREATING" ?
      "The payment order is being prepared." : "Open checkout. Complete payment or resume it if you closed the window.";

  return <div className="onboarding-space">
    <SubscriptionDetails detail={query.data} />
    <Card title="Checkout and renewal">
      {providerMode === "test" && <p className="onboarding-note">Cashfree Sandbox Mode</p>}
      <p>Renewals require you to approve a new payment. The same plan can be renewed in the final 14 days. Plan changes are available after the paid period ends.</p>
      {feedback && !(activated && !pending) && <p role="status">{feedback}</p>}
      {start.error && <p role="alert" className="portal-error">{errorMessage(start.error)}</p>}
      {needsReview && <p className="onboarding-note">The latest payment requires review. Contact support before trying again.</p>}
      {!providerMode && !query.data.options.some((plan) => [plan.monthlyAmount, plan.threeMonthAmount, plan.sixMonthAmount, plan.annualAmount].some((amount) => amount === 0)) ?
        <p>Payment collection is unavailable in this environment.</p> : subscription?.hold === "ADMIN" ?
        <p>Contact support about this administrative hold.</p> : pending ? <div className="onboarding-space">
        <p>{pending.planName} · {money(pending.amount)} · {label(pending.interval)}</p>
        <p role="status">{checkoutDescription}</p>
        <div className="onboarding-controls">
          {pending.launch && <button className="shipping-button" disabled={busy} onClick={() => { void launch(pending); }}>Resume checkout</button>}
          <button className="shipping-button secondary" onClick={() => { void refresh(); }}>Refresh payment status</button>
        </div>
      </div> : needsReview ? null : waitingForWindow ?
        <p>Renewal opens {date(subscription.renewalOpensAt ?? "")}.</p> : <ChoosePlan detail={query.data} launch={start.mutate} saving={start.isPending || busy} />}
    </Card>
    {subscription?.periodEnd && !pending && subscription.state !== "CANCELLED" && subscription.state !== "EXPIRED" &&
      <Card title="Cancellation">
        {subscription.cancelAtEnd ? <p>Your subscription is scheduled to end on {date(subscription.periodEnd)}.</p> : confirmCancel ?
          <div className="onboarding-space"><p>Confirm cancellation at the end of the paid period.</p><div className="onboarding-controls">
            <button className="shipping-button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Confirm cancellation</button>
            <button className="shipping-button secondary" onClick={() => setConfirmCancel(false)}>Keep subscription</button>
          </div></div> : <button className="shipping-button secondary" onClick={() => setConfirmCancel(true)}>Cancel at period end</button>}
        {cancel.error && <p role="alert" className="portal-error">{errorMessage(cancel.error)}</p>}
      </Card>}
    <BillingRecords title="Payment history" queryKey={[...key, "payments"]} load={(signal, cursor) => billingApi.paymentHistory(id, signal, cursor)}
      render={(row) => <><strong>{label(row.state)}</strong><span>{row.checkout.planName} · {money(row.checkout.amount)}</span>
        <span>{date(row.createdAt)}</span>{row.refundedAmount > 0 && <span>Refunded {money(row.refundedAmount)}</span>}</>} />
    <InvoiceHistory id={id} />
    <SubscriptionHistory id={id} />
  </div>;
}
