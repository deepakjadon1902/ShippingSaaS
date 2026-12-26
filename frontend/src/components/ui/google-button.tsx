import type { ComponentProps } from "react";
import { Button } from "./button";

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
    <path fill="#4285F4" d="M21.35 12.21c0-.79-.07-1.55-.23-2.28H12v4.31h5.21c-.22 1.15-.88 2.12-1.88 2.77v2.3h3.04c1.78-1.64 2.98-4.07 2.98-7.1z" />
    <path fill="#34A853" d="M12 21.75c2.55 0 4.69-.84 6.25-2.29l-3.04-2.3c-.84.56-1.91.89-3.21.89-2.46 0-4.55-1.66-5.3-3.9H3.56v2.37A9.45 9.45 0 0 0 12 21.75z" />
    <path fill="#FBBC05" d="M6.7 14.15A5.68 5.68 0 0 1 6.4 12c0-.75.13-1.47.3-2.15V7.48H3.56A9.48 9.48 0 0 0 2.55 12c0 1.53.36 2.97 1.01 4.27l3.14-2.12z" />
    <path fill="#EA4335" d="M12 5.95c1.39 0 2.64.48 3.62 1.42l2.71-2.71C16.69 3.12 14.55 2.25 12 2.25a9.45 9.45 0 0 0-8.44 5.23L6.7 9.6c.75-2.24 2.84-3.65 5.3-3.65z" />
  </svg>;
}

export function GoogleButton({ children = "Continue with Google", ...props }: ComponentProps<typeof Button>) {
  return <Button
    {...props}
    type="button"
    variant="outline"
    className={`h-12 w-full rounded-xl border-[#747775] bg-white text-[15px] font-semibold text-[#1f1f1f] shadow-sm hover:border-[#747775] hover:bg-[#f8fafd] hover:text-[#1f1f1f] ${props.className ?? ""}`}
  >
    <GoogleMark />
    <span>{children}</span>
  </Button>;
}
