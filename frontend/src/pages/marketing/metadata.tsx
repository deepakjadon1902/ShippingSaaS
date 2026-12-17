import { useEffect } from "react";
import { useLocation } from "react-router";
import { publicPages, publicTitle } from "./content";

export const canonicalOrigin = "https://shipping.brajmart.com";
export function marketingPath(value: string): keyof typeof publicPages | undefined {
  const path = value.toLowerCase().replace(/\/+$/, "") || "/";
  return Object.hasOwn(publicPages, path) ? path as keyof typeof publicPages : undefined;
}

export function SiteMetadata() {
  const { pathname } = useLocation();
  useEffect(() => {
    const path = marketingPath(pathname);
    document.title = path ? publicTitle(path) : "BrajMart Shipping";
    const robots = document.querySelector('meta[name="robots"]');
    const description = document.querySelector('meta[name="description"]');
    robots?.setAttribute("content", path && import.meta.env.MODE !== "staging" ? "index,follow" : "noindex");
    description?.setAttribute("content", path ? publicPages[path][1] : "");
    document.querySelector('link[rel="canonical"]')?.remove();
    if (path) {
      const link = document.createElement("link");
      link.rel = "canonical";
      link.href = canonicalOrigin + path;
      document.head.append(link);
    }
  }, [pathname]);
  return null;
}
