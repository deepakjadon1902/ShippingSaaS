import { z } from "zod";

export const notificationCategories = ["SECURITY", "ACCOUNT", "TEAM", "ORDER", "SHIPMENT", "FINANCIAL", "BILLING", "SYSTEM"] as const;
export type NotificationCategory = typeof notificationCategories[number];
export const mandatoryCategories = new Set<NotificationCategory>(["SECURITY", "ACCOUNT"]);

const catalog = {
  general: {
    version: 1,
    subject: "{{title}} · BrajMart Shipping",
    text: "{{body}}\n\nOpen BrajMart Shipping to review this update.",
    html: "<p>{{body}}</p><p>Open BrajMart Shipping to review this update.</p>",
    required: ["title", "body"],
  },
} as const;

export const templateKey = z.enum(["general"]);

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function renderTemplate(key: string, values: Record<string, string>) {
  const template = catalog[key as keyof typeof catalog];
  if (!template) throw new Error("Unknown notification template");
  for (const variable of template.required) if (!(variable in values)) throw new Error(`Missing template variable: ${variable}`);
  const safe = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, escape(value)]));
  const replace = (source: string) => source.replace(/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g, (_match, name: string) => safe[name] ?? "");
  return { key, version: template.version, subject: replace(template.subject), text: replace(template.text), html: replace(template.html) };
}

export function templateCatalog() {
  return Object.entries(catalog).map(([key, value]) => ({ key, version: value.version, subject: value.subject, required: value.required }));
}
