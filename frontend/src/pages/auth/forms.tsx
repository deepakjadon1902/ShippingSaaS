import { useEffect, useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { useForm, type DefaultValues, type FieldPath, type FieldValues, type UseFormRegisterReturn } from "react-hook-form";
import { Link } from "react-router";
import { Activity, ArrowLeft, Eye, EyeOff, LoaderCircle, PackageCheck, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api-client";
import { cn } from "@/utils/cn";

export function AuthLayout({ title, help, children, footer }: {
  title: string; help?: string; children: ReactNode; footer?: ReactNode;
}) {
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, []);
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#f6f9f8] text-[#102632]">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_8%_0%,rgba(31,203,180,0.12),transparent_26%),radial-gradient(circle_at_94%_92%,rgba(220,238,234,0.7),transparent_32%)]" />
      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8 lg:px-10">
        <Link to="/" className="group inline-flex items-center gap-3 text-[15px] font-bold tracking-[-0.01em] text-[#102632]">
          <span className="grid size-9 place-items-center rounded-xl bg-[#20cdb7] text-[#08202a] shadow-[0_8px_24px_rgba(31,203,180,0.2)] transition-transform group-hover:-rotate-3">
            <PackageCheck aria-hidden="true" className="size-[19px]" strokeWidth={2.4} />
          </span>
          <span>BrajMart <span className="font-medium text-[#607177]">Shipping</span></span>
        </Link>
        <Link to="/status" className="inline-flex items-center gap-2 rounded-full border border-[#d9e5e2] bg-white px-3.5 py-2 text-xs font-semibold text-[#4d6268] transition-colors hover:border-[#20cdb7] hover:text-[#087d71] sm:text-sm">
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          Service status
        </Link>
      </header>
      <main className="relative z-10 mx-auto grid max-w-7xl items-start gap-8 px-4 pb-10 pt-4 sm:px-8 sm:pt-8 lg:grid-cols-[minmax(0,1fr)_minmax(28rem,0.78fr)] lg:gap-16 lg:px-10 lg:py-10">
        <section className="hidden self-start rounded-[1.75rem] border border-[#1f4652] bg-[#102832] p-8 shadow-[0_24px_90px_rgba(0,0,0,0.18)] lg:sticky lg:top-6 lg:block xl:p-10">
          <div className="mb-9 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-teal-200">
            <span className="size-1.5 rounded-full bg-teal-300 shadow-[0_0_10px_#5eead4]" />
            BrajMart Shipping / Workspace
          </div>
          <h2 className="max-w-lg text-[2.65rem] font-semibold leading-[1.08] tracking-[-0.045em] text-white">One clear place for every shipment.</h2>
          <p className="mt-5 max-w-md text-[15px] leading-7 text-slate-300">Bring orders, courier services, and tracking together with access that stays scoped to the right business.</p>
          <ProductPreview />
          <div className="mt-7 flex items-start gap-3 border-t border-white/10 pt-6">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-teal-300/10 text-teal-200"><ShieldCheck aria-hidden="true" className="size-4" /></span>
            <p className="text-xs leading-5 text-slate-400"><strong className="font-semibold text-slate-200">Private by design.</strong><br />Business data stays inside the workspace it belongs to.</p>
          </div>
        </section>
        <section aria-labelledby="auth-title" className="mx-auto w-full max-w-[31rem] rounded-[1.75rem] border border-[#dce7e4] bg-white p-5 shadow-[0_20px_55px_rgba(16,38,50,0.08)] sm:p-8 lg:p-10">
          <div className="mb-8">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.18em] text-[#079b89]">Welcome to BrajMart</p>
            <h1 id="auth-title" className="text-[2rem] font-semibold leading-tight tracking-[-0.035em] text-[#102632] sm:text-[2.35rem]">{title}</h1>
            {help && <p className="mt-3 text-[14px] leading-6 text-[#607177]">{help}</p>}
          </div>
          {children}
          {footer && <div className="mt-8 border-t border-[#e5ecea] pt-5 text-center text-sm text-[#607177]">{footer}</div>}
        </section>
      </main>
    </div>
  );
}

function ProductPreview() {
  return <div className="mt-9 rounded-2xl border border-white/10 bg-[#091923] p-4 shadow-[0_18px_45px_rgba(0,0,0,0.2)]">
    <div className="flex items-center justify-between border-b border-white/10 pb-4">
      <div className="flex items-center gap-2.5"><span className="grid size-8 place-items-center rounded-lg bg-teal-300/10 text-teal-200"><Activity aria-hidden="true" className="size-4" /></span>
        <div><strong className="block text-sm font-semibold text-white">Workspace overview</strong><span className="text-[11px] text-slate-500">A focused view of the day</span></div>
      </div>
      <span className="rounded-full border border-teal-300/20 bg-teal-300/[0.08] px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-teal-200">Preview</span>
    </div>
    <div className="mt-4 grid grid-cols-3 gap-2">
      {[["Orders", "Organised"], ["Shipments", "Moving"], ["Tracking", "Visible"]].map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-white/[0.035] p-3">
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</span><strong className="mt-2 block text-xs font-semibold text-slate-200">{value}</strong>
      </div>)}
    </div>
    <div className="mt-3 space-y-2 rounded-xl border border-white/10 bg-white/[0.025] p-3">
      {["Prepare your dispatch", "Choose a courier service", "Follow delivery progress"].map((item, index) => <div key={item} className="flex items-center gap-2.5 text-xs text-slate-300">
        <span className={cn("grid size-5 place-items-center rounded-full text-[10px] font-bold", index === 0 ? "bg-teal-300 text-slate-950" : "bg-white/10 text-slate-400")}>{index + 1}</span>{item}
      </div>)}
    </div>
  </div>;
}

export const textLink = "font-semibold text-[#087d71] underline-offset-4 hover:text-[#05685f] hover:underline focus-visible:underline";

export function AuthDivider({ label = "or continue with" }: { label?: string }) {
  return <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#839398]">
    <span className="h-px flex-1 bg-[#e2e9e7]" />
    <span>{label}</span>
    <span className="h-px flex-1 bg-[#e2e9e7]" />
  </div>;
}

export function AuthField({ label, field, error, ...input }: InputHTMLAttributes<HTMLInputElement> & {
  label: string; field: UseFormRegisterReturn; error?: string;
}) {
  const [visible, setVisible] = useState(false);
  const { className, type, ...inputProps } = input;
  const password = type === "password";
  return <div className="min-w-0">
    <label htmlFor={field.name} className="mb-2 block text-[13px] font-semibold tracking-[0.01em] text-[#30484f]">{label}</label>
    <div className="relative">
      <input {...inputProps} {...field} id={field.name} type={password && visible ? "text" : type} aria-invalid={!!error}
        aria-describedby={error ? `${field.name}-error` : undefined}
        style={{ color: "#102632", WebkitTextFillColor: "#102632" }}
        className={cn("h-12 w-full rounded-xl border bg-[#f7faf9] px-4 text-[15px] text-[#102632] outline-none transition-all placeholder:text-[#849499] focus:border-[#20bfae] focus:bg-white focus:ring-4 focus:ring-[#20cdb7]/15 [&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#f7faf9]",
          password && "pr-12", error ? "border-rose-400/80 focus:border-rose-300 focus:ring-rose-300/10" : "border-[#d7e3e0]", className)} />
      {password && <button type="button" aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
        className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-[#607177] transition-colors hover:text-[#087d71] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#20bfae]">
        {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
      </button>}
    </div>
    {error && <p id={`${field.name}-error`} className="mt-1 text-xs font-medium text-rose-700">{error}</p>}
  </div>;
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? "alert" : "status"} className={cn(
    "rounded-xl border px-3.5 py-3 text-sm leading-5",
    error ? "border-rose-200 bg-rose-50 text-rose-800" : "border-[#b7e9e1] bg-[#effbf8] text-[#116b62]",
  )}>{children}</p>;
}

export function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <Button type="submit" disabled={busy} className="h-12 w-full rounded-xl bg-[#20cdb7] text-[15px] font-bold text-[#08202a] shadow-[0_10px_24px_rgba(31,203,180,0.2)] hover:bg-[#16bba7]">
    {busy && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
    {busy ? "Please wait" : children}
  </Button>;
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
}

export function useAuthForm<Fields extends FieldValues>(defaults: DefaultValues<Fields>) {
  const form = useForm<Fields>({ defaultValues: defaults });
  const [error, setError] = useState("");
  const submit = (work: (values: Fields) => Promise<unknown>) => form.handleSubmit(async (values) => {
    setError("");
    try {
      await work(values);
    } catch (failure) {
      if (failure instanceof ApiError) {
        for (const [key, messages] of Object.entries(failure.details.fieldErrors ?? {})) {
          if (Object.hasOwn(defaults, key) && messages[0]) {
            form.setError(key as FieldPath<Fields>, { type: "server", message: messages[0] });
          }
        }
      }
      setError(errorMessage(failure));
    }
  });
  return { ...form, error, submit };
}

export function useEmailToken() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [token]);
  return token;
}
