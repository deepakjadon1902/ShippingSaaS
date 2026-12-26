import type { AuthConfig } from "../../config/auth-env.js";

export interface AuthEmail {
  to: string;
  purpose: "verification" | "reset";
  link?: string;
  reference: string;
  otp?: string;
}

export interface AuthMailer {
  send(email: AuthEmail): Promise<"accepted" | "unavailable">;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function messageCopy(purpose: AuthEmail["purpose"]) {
  return purpose === "verification"
    ? {
      subject: "Verify your BrajMart Shipping email",
      heading: "Verify your email address",
      intro: "Confirm your email to finish setting up your BrajMart Shipping account.",
      action: "Verify email address",
    }
    : {
      subject: "Your BrajMart Shipping password reset code",
      heading: "Your password reset code",
      intro: "Use this one-time code to continue resetting your BrajMart Shipping password.",
      action: "Password reset code",
    };

}

export function createAuthMailer(config: AuthConfig["mail"]): AuthMailer {
  if (!config) return { send: async () => "unavailable" };
  return {
    async send({ to, purpose, link = "", reference, otp }) {
      const copy = messageCopy(purpose);
      const safeLink = escapeHtml(link);
      const safeOtp = escapeHtml(otp ?? "");
      const isOtp = purpose === "reset" && !!otp;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(2200),
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `brajmart-auth-${reference}`,
        },
        body: JSON.stringify({
          from: config.from,
          to: [to],
          subject: copy.subject,
          text: isOtp
            ? [copy.intro, `Your code: ${otp}`, "This code expires in 10 minutes.", "If you did not request this email, you can ignore it."].join("\n\n")
            : [copy.intro, link, "If you did not request this email, you can ignore it."].join("\n\n"),
          html: `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;background:#f1f5f9;color:#0f172a;font-family:Arial,Helvetica,sans-serif;line-height:1.6">
    <div style="padding:32px 16px">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dbe4ee;border-radius:16px;overflow:hidden">
        <div style="padding:24px 32px;background:#0f172a;color:#ffffff">
          <div style="font-size:20px;font-weight:700;letter-spacing:.2px"><a href="${safeLink}" style="color:#ffffff;text-decoration:none">BrajMart Shipping</a></div>
          <div style="margin-top:4px;color:#99f6e4;font-size:13px">Reliable shipping operations for your business</div>
        </div>
        <div style="padding:32px">
          <h1 style="margin:0 0 12px;font-size:26px;line-height:1.25;color:#0f172a">${copy.heading}</h1>
          <p style="margin:0 0 24px;color:#475569">${copy.intro}</p>
          ${isOtp
            ? `<div style="margin:0 0 24px;padding:18px 20px;border:1px solid #99f6e4;border-radius:12px;background:#f0fdfa;text-align:center"><div style="color:#0f766e;font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase">${copy.action}</div><div style="margin-top:8px;color:#0f172a;font-size:32px;font-weight:800;letter-spacing:8px">${safeOtp}</div></div><p style="margin:0;color:#64748b;font-size:13px">This code expires in 10 minutes. Enter it on the password recovery page.</p>`
            : `<p style="margin:0 0 28px"><a href="${safeLink}" style="display:inline-block;padding:13px 22px;border-radius:8px;background:#14b8a6;color:#ffffff;font-weight:700;text-decoration:none">${copy.action}</a></p><p style="margin:0 0 8px;color:#64748b;font-size:13px">This secure link expires automatically. If the button does not work, open the verification page from this link:</p><p style="margin:0;word-break:break-all;font-size:13px"><a href="${safeLink}" style="color:#0f766e">Open BrajMart Shipping</a></p>`}
        </div>
        <div style="padding:18px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px">
          If you did not request this email, you can safely ignore it.
        </div>
      </div>
    </div>
  </body>
</html>`,
        }),
      });
      await response.body?.cancel();
      return response.ok ? "accepted" : "unavailable";
    },
  };
}
