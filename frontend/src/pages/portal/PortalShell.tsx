import { ArrowUpRight, ChevronRight, LogOut, Menu, PanelLeftClose } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, Link, useLocation } from "react-router";
import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { ApiError } from "@/services/api-client";
import { authApi, type AccountIdentity } from "@/services/auth-api";
import { clearSessionCache } from "@/services/session-cache";
import { errorMessage } from "../auth/forms";
import { Brand } from "../marketing/PublicSite";
import type { PortalPage } from "./navigation";

export function PortalMessage({ title, children }: { title: string; children: ReactNode }) {
  return <section className="portal-card portal-message light-ui" aria-label={title}>
    <h2>{title}</h2>{children}
  </section>;
}

export function PortalFailure({ error, retry }: { error: Error; retry?: () => void }) {
  const code = error instanceof ApiError ? error.details.status : null;
  return <PortalMessage title={code === 403 || code === 404 ? "Access unavailable" : "There was a problem"}>
    <p role="alert">{errorMessage(error)}</p>
    {retry && <button className="shipping-button secondary" onClick={retry}>Try again</button>}
  </PortalMessage>;
}

export function PortalShell({ account, identity, admin, pages, selected, controls, children }: {
  account: AccountIdentity; identity: string; admin?: boolean; pages: readonly PortalPage[];
  selected: string; controls?: ReactNode; children: ReactNode;
}) {
  const area = admin ? "Platform admin" : "Workspace";
  const base = admin ? "/admin" : "/app";
  const location = useLocation();
  const details = useRef<HTMLDetailsElement>(null);
  const navigate = useNavigate();
  const cache = useQueryClient();
  const leave = async () => {
    await clearSessionCache(cache);
    void navigate("/login", { replace: true });
  };
  const logout = useMutation({ mutationFn: authApi.logout, onSuccess: leave,
    onError: (error) => { if (error instanceof ApiError && error.details.status === 401) void leave(); } });
  useEffect(() => { if (details.current) details.current.open = false; }, [location.pathname]);
  const nav = (label: string) => <nav className="portal-links" aria-label={label}>
    {pages.map(({ path, label, icon: Icon }) => <NavLink key={path} end={!path} to={path ? `${base}/${path}` : base}>
      <Icon size={18} aria-hidden />{label}
    </NavLink>)}
  </nav>;
  return <div className={`portal light-ui ${admin ? "platform-portal" : "client-portal"}`}>
    <a className="skip-link" href="#portal-content">Skip to content</a>
    <aside className="portal-sidebar">
      <Brand to={base} area={area} />
      {nav(admin ? "Platform navigation" : "Workspace navigation")}
      <Link className="portal-home" to="/">Public website <ArrowUpRight size={15} aria-hidden /></Link>
    </aside>
    <div className="portal-body">
      <header className="portal-header">
        <details ref={details} className="portal-mobile" onKeyDown={(event) => {
          if (event.key === "Escape" && details.current?.open) {
            details.current.open = false;
            details.current.querySelector("summary")?.focus();
          }
        }}>
          <summary aria-label={`Open ${area.toLowerCase()} navigation`}><Menu size={22} aria-hidden /></summary>
          <div className="portal-mobile-panel"><Brand to={base} area={area} />{nav("Mobile portal navigation")}
            <button className="shipping-button secondary" onClick={() => {
              if (details.current) details.current.open = false;
              details.current?.querySelector("summary")?.focus();
            }}><PanelLeftClose size={17} aria-hidden /> Close menu</button>
          </div>
        </details>
        <div className="portal-identity">{controls}</div>
        <div className="portal-account">
          <Link to="/account" title={account.email}>{account.name}<small>{identity}</small></Link>
          <button className="portal-icon-button" aria-label="Sign out" title="Sign out" disabled={logout.isPending}
            onClick={() => logout.mutate()}><LogOut aria-hidden size={19} /></button>
        </div>
      </header>
      <main id="portal-content" className="portal-content">
        <nav className="portal-crumb" aria-label="Breadcrumb"><Link to={base}>{area}</Link>
          <ChevronRight size={15} aria-hidden /><span aria-current="page">{selected}</span>
        </nav>
        {logout.error && <p className="portal-error" role="alert">{errorMessage(logout.error)}</p>}
        <h1>{selected}</h1>
        {children}
      </main>
    </div>
  </div>;
}
