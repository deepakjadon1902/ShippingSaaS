import { useEffect, useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { useForm, type DefaultValues, type FieldPath, type FieldValues, type UseFormRegisterReturn } from "react-hook-form";
import { Link } from "react-router";
import { ArrowLeft, LoaderCircle, PackageCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api-client";
import { cn } from "@/utils/cn";

export function AuthLayout({ title, help, children, footer }: {
  title: string; help?: string; children: ReactNode; footer?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top_left,#213747_0%,#111c26_55%)]">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-6 sm:px-8">
        <Link to="/" className="inline-flex items-center gap-2.5 font-semibold text-slate-100">
          <PackageCheck aria-hidden="true" className="size-6 text-teal-300" />
          BrajMart Shipping
        </Link>
        <Link to="/status" className="inline-flex items-center gap-1.5 text-sm text-slate-300 hover:text-teal-200">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Service status
        </Link>
      </header>
      <main className="mx-auto max-w-[36rem] px-4 pt-6 pb-14 sm:px-7 sm:pt-14">
        <section aria-labelledby="auth-title" className="rounded-2xl border border-slate-700 bg-slate-950/70 p-5 shadow-xl shadow-slate-950/20 sm:p-9">
          <h1 id="auth-title" className="text-3xl font-semibold tracking-tight text-slate-50 sm:text-4xl">{title}</h1>
          {help && <p className="mt-3 text-sm leading-6 text-slate-300">{help}</p>}
          <div className="mt-7">{children}</div>
          {footer && <div className="mt-7 border-t border-slate-800 pt-5 text-sm text-slate-300">{footer}</div>}
        </section>
      </main>
    </div>
  );
}

export const textLink = "font-semibold text-teal-200 underline-offset-4 hover:underline focus-visible:underline";

export function AuthField({ label, field, error, ...input }: InputHTMLAttributes<HTMLInputElement> & {
  label: string; field: UseFormRegisterReturn; error?: string;
}) {
  return <div className="min-w-0">
    <label htmlFor={field.name} className="mb-1.5 block text-sm font-medium text-slate-100">{label}</label>
    <input {...input} {...field} id={field.name} aria-invalid={!!error}
      aria-describedby={error ? `${field.name}-error` : undefined}
      className={cn("h-11 w-full rounded-md border bg-slate-900 px-3 text-base text-slate-50 outline-none focus:border-teal-300",
        error ? "border-rose-400" : "border-slate-700")} />
    {error && <p id={`${field.name}-error`} className="mt-1 text-xs text-rose-200">{error}</p>}
  </div>;
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? "alert" : "status"} className={cn(
    "rounded-lg border px-3.5 py-3 text-sm leading-5",
    error ? "border-rose-800 bg-rose-950/50 text-rose-100" : "border-teal-800 bg-teal-950/50 text-teal-100",
  )}>{children}</p>;
}

export function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <Button type="submit" disabled={busy} className="w-full">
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
