import type { AuthConfig } from "../../config/auth-env.js";

export interface AuthEmail {
  to: string;
  purpose: "verification" | "reset";
  link: string;
  reference: string;
}

export interface AuthMailer {
  send(email: AuthEmail): Promise<"accepted" | "unavailable">;
}

export function createAuthMailer(config: AuthConfig["mail"]): AuthMailer {
  if (!config) return { send: async () => "unavailable" };
  return {
    async send({ to, purpose, link, reference }) {
      const verification = purpose === "verification";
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
          subject: verification ? "Verify your BrajMart Shipping email" : "Reset your BrajMart Shipping password",
          text: [
            verification ? "Verify your email address for BrajMart Shipping." : "Open the link to choose a new password.",
            link,
            "If you did not request this email, you can ignore it.",
          ].join("\n\n"),
        }),
      });
      await response.body?.cancel();
      return response.ok ? "accepted" : "unavailable";
    },
  };
}
