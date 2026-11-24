import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { errorMessage } from "../auth/forms";

export function DownloadWorkbook({ filename, text, load }: { filename: string; text: string; load: () => Promise<Blob> }) {
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const action = useMutation({ mutationFn: load, onSuccess: (file) => {
    if (!active.current) return;
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } });
  return <>
    <button className="shipping-button secondary" type="button" disabled={action.isPending} onClick={() => action.mutate()}>{action.isPending ? "Preparing download…" : text}</button>
    {action.error && <p className="portal-error" role="alert">{errorMessage(action.error)}</p>}
  </>;
}
