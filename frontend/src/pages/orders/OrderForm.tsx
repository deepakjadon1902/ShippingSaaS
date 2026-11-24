import { useRef, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiError } from "@/services/api-client";
import { type Order, type OrderInput } from "@/services/orders-api";
import { errorMessage } from "../auth/forms";
import { Card } from "../onboarding/common";

type Item = OrderInput["items"][number];
const emptyItem: Item = { productName: "", sku: null, quantity: 1, unitPrice: "", hsn: null, metadata: null };
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value / 100);
const paise = (value: string) => {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return 0;
  const [rupees, fraction = ""] = value.split(".");
  return Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
};

type Field = { key: string; label: string; required?: boolean; type?: string; max?: number; min?: number; step?: string; length?: number; initial?: string | number };
const identification: Field[] = [
  { key: "merchantNumber", label: "Merchant order number", required: true, length: 64 }, { key: "externalReference", label: "External reference", length: 100 },
  { key: "customerName", label: "Customer name", required: true, length: 100 }, { key: "customerPhone", label: "Customer phone", type: "tel", required: true, length: 24 },
  { key: "customerEmail", label: "Customer email", type: "email", length: 254 }, { key: "recipientName", label: "Recipient name", length: 100 },
  { key: "recipientPhone", label: "Recipient phone", type: "tel", length: 24 },
];
const address: Field[] = [
  { key: "address1", label: "Address line 1", required: true, length: 200 }, { key: "address2", label: "Address line 2", length: 200 },
  { key: "landmark", label: "Landmark", length: 100 }, { key: "city", label: "City", required: true, length: 100 },
  { key: "region", label: "State or region", required: true, length: 100 }, { key: "postalCode", label: "Postal code", required: true, length: 12 },
  { key: "country", label: "Two-letter country code", required: true, length: 2, initial: "IN" }, { key: "addressNotes", label: "Address notes", length: 300 },
];
const packages: Field[] = [
  { key: "weightKg", label: "Weight (kg)", type: "number", min: 0.001, max: 1000, step: "0.001" },
  ...["Length", "Width", "Height"].map((label) => ({ key: `${label.toLowerCase()}Cm`, label: `${label} (cm)`, type: "number", min: 0.01, max: 500, step: "0.01" })),
  { key: "packageCount", label: "Package count", type: "number", min: 1, max: 100, initial: 1, required: true },
  { key: "handlingNotes", label: "Handling notes", length: 300 },
];

export function OrderForm({ current, save }: { current?: Order; save: (input: OrderInput, key: string, revision?: number) => Promise<unknown> }) {
  const [items, setItems] = useState(() => (current?.items ?? [emptyItem]).map(({ productName, sku, quantity, unitPrice, hsn, metadata }) =>
    ({ key: crypto.randomUUID(), value: { productName, sku, quantity, unitPrice, hsn, metadata } })));
  const [payment, setPayment] = useState(current?.paymentMode ?? "PREPAID");
  const [charges, setCharges] = useState({ shipping: current?.shipping ?? "0", discount: current?.discount ?? "0", tax: current?.tax ?? "" });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const command = useRef<{ digest: string; key: string }>(null);
  const loadedRevision = useRef(current?.revision);
  const mutation = useMutation({ mutationFn: (input: OrderInput) => {
    const digest = JSON.stringify(input);
    if (command.current?.digest !== digest) command.current = { digest, key: crypto.randomUUID() };
    return save(input, command.current.key, loadedRevision.current);
  }, onError: (error) => {
    if (error instanceof ApiError) setErrors(error.details.fieldErrors ?? {});
  } });
  const sub = items.reduce((sum, entry) => sum + BigInt(paise(entry.value.unitPrice)) * BigInt(Number.isSafeInteger(entry.value.quantity) ? entry.value.quantity : 0), 0n);
  const total = sub + BigInt(paise(charges.shipping)) + BigInt(paise(charges.tax)) - BigInt(paise(charges.discount));

  function updateItem(id: string, key: keyof Item, value: Item[typeof key]) {
    setItems((rows) => rows.map((row) => row.key === id ? { ...row, value: { ...row.value, [key]: value } } : row));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    const optional = (name: string) => value(name) || null;
    setErrors({});
    mutation.mutate({ merchantNumber: value("merchantNumber"), externalReference: optional("externalReference"), customerName: value("customerName"),
      customerPhone: value("customerPhone"), customerEmail: optional("customerEmail"), recipientName: optional("recipientName"), recipientPhone: optional("recipientPhone"),
      address1: value("address1"), address2: optional("address2"), landmark: optional("landmark"), city: value("city"), region: value("region"),
      postalCode: value("postalCode"), country: value("country"), addressNotes: optional("addressNotes"), paymentMode: payment,
      shipping: charges.shipping || "0", discount: charges.discount || "0", tax: charges.tax || null, codAmount: payment === "COD" ? optional("codAmount") : null,
      weightKg: optional("weightKg"), lengthCm: optional("lengthCm"), widthCm: optional("widthCm"), heightCm: optional("heightCm"),
      packageCount: Number(value("packageCount")), handlingNotes: optional("handlingNotes"), items: items.map((item) => item.value),
    });
  }

  function fieldError(key: string) {
    return errors[key]?.length ? <span id={`order-error-${key}`} className="portal-error">{errors[key].join(" ")}</span> : null;
  }

  function field(field: Field) {
    const model = current?.[field.key as keyof Order];
    return <label key={field.key}>{field.label}
      <input name={field.key} type={field.type ?? "text"} required={field.required} maxLength={field.length} min={field.min} max={field.max} step={field.step}
        defaultValue={typeof model === "number" || typeof model === "string" ? model : field.initial}
        aria-invalid={Boolean(errors[field.key])} aria-describedby={errors[field.key] ? `order-error-${field.key}` : undefined} />
      {fieldError(field.key)}</label>;
  }

  return <form className="onboarding-space" onSubmit={submit}>
    <Card title="Order and customer"><div className="onboarding-fields">{identification.map(field)}</div></Card>
    <Card title="Delivery address"><div className="onboarding-fields">{address.map(field)}</div></Card>
    <Card title="Order items">
      <div className="onboarding-space">{items.map(({ key, value }, index) => <fieldset className="order-fieldset" key={key}>
        <legend>Item {index + 1}</legend>
        <div className="onboarding-fields">
          {([{ name: "productName", label: "Product name", required: true, max: 160 }, { name: "sku", label: "SKU", max: 80 },
            { name: "hsn", label: "HSN", max: 8 }, { name: "metadata", label: "Item metadata", max: 250 }] as const).map((input) =>
            <label key={input.name}>{input.label}<input value={value[input.name] ?? ""} maxLength={input.max} required={"required" in input}
              onChange={(event) => updateItem(key, input.name, event.target.value || (input.name === "productName" ? "" : null))} />{fieldError(`items.${index}.${input.name}`)}</label>)}
          <label>Quantity<input type="number" min={1} max={100000} required value={value.quantity || ""}
            onChange={(event) => updateItem(key, "quantity", Number(event.target.value))} />{fieldError(`items.${index}.quantity`)}</label>
          <label>Unit price (INR)<input type="number" min={0} max={9999999999.99} step="0.01" required value={value.unitPrice}
            onChange={(event) => updateItem(key, "unitPrice", event.target.value)} />{fieldError(`items.${index}.unitPrice`)}</label>
        </div>
        <div className="onboarding-controls"><strong>{money(paise(value.unitPrice) * value.quantity)}</strong>
          {items.length > 1 && <button type="button" className="shipping-button secondary" onClick={() => setItems((rows) => rows.filter((row) => row.key !== key))}>Remove item {index + 1}</button>}</div>
      </fieldset>)}</div>
      {fieldError("items")}
      <button type="button" className="shipping-button secondary" disabled={items.length >= 50}
        onClick={() => setItems((rows) => [...rows, { key: crypto.randomUUID(), value: emptyItem }])}>Add item</button>
    </Card>
    <Card title="Payment and totals">
      <div className="onboarding-fields">
        <label>Payment mode<select value={payment} onChange={(event) => setPayment(event.target.value === "COD" ? "COD" : "PREPAID")}>
          <option value="PREPAID">Prepaid</option><option value="COD">Cash on delivery</option></select></label>
        {payment === "COD" && field({ key: "codAmount", label: "COD amount (INR)", required: true, type: "number", min: 0.01, step: "0.01" })}
        {([ ["shipping", "Shipping charges (INR)"], ["discount", "Discount (INR)"], ["tax", "Tax amount (INR, if applicable)"] ] as const).map(([key, label]) =>
          <label key={key}>{label}<input type="number" min={0} max={9999999999.99} step="0.01" value={charges[key]}
            onChange={(event) => setCharges({ ...charges, [key]: event.target.value })} />{fieldError(key)}</label>)}
      </div>
      <dl className="onboarding-facts" aria-live="polite"><div><dt>Subtotal</dt><dd>{sub <= 999_999_999_999n ? money(Number(sub)) : "Amount exceeds limit"}</dd></div>
        <div><dt>Order total</dt><dd>{total >= 0n && total <= 999_999_999_999n ? money(Number(total)) : "Review order amounts"}</dd></div></dl>
    </Card>
    <Card title="Package preparation"><div className="onboarding-fields">{packages.map(field)}</div></Card>
    {mutation.error && <p role="alert" className="portal-error">{errorMessage(mutation.error)}</p>}
    <div className="onboarding-controls"><button className="shipping-button" disabled={mutation.isPending}>{mutation.isPending ? "Saving…" : "Save draft"}</button></div>
  </form>;
}
