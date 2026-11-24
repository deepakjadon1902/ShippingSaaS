import { ArrowDownRight, ArrowRight, Box, ChevronDown, Mail, Menu, UsersRound } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { features, onboarding, publicPages, questions } from "./content";

type NavigationLink = readonly [label: string, href: string];
const topLinks: readonly NavigationLink[] = [["Features", "/features"], ["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["About", "/about"]];
const helpLinks: readonly NavigationLink[] = [["Contact", "/contact"], ["FAQ", "/faq"], ["Privacy Policy", "/privacy"], ["Terms and Conditions", "/terms"]];
const mobileLinks: readonly NavigationLink[] = [...topLinks, ["Contact", "/contact"], ["Sign in", "/login"], ["Get started", "/register"]];
const footerLinks: readonly NavigationLink[] = [...topLinks, ...helpLinks, ["Service status", "/status"]];
const support = "support@brajmart.com";
const contactLink = `mailto:${support}?subject=BrajMart%20Shipping%20enquiry`;

export function Brand({ to = "/", area }: { to?: string; area?: string }) {
  return <Link to={to} className="shipping-brand" aria-label={area ? `BrajMart Shipping ${area}` : "BrajMart Shipping home"}>
    <span className="brand-icon"><Box aria-hidden strokeWidth={2} /></span>
    <span>BrajMart<span className="brand-word"> Shipping</span>{area && <small>{area}</small>}</span>
  </Link>;
}

function Actions({ children = "Create workspace", secondary = true }: { children?: ReactNode; secondary?: boolean }) {
  return <div className="marketing-actions">
    <Link className="shipping-button" to="/register">{children}<ArrowRight aria-hidden size={18} /></Link>
    {secondary && <Link className="shipping-button secondary" to="/how-it-works">See how it works</Link>}
  </div>;
}

function Home() {
  return <>
    <section className="marketing-wrap marketing-hero">
      <div className="hero-copy">
        <p className="marketing-eyebrow"><span /> SHIPPING WORKSPACE</p>
        <h1>Get your shipping <em>in order.</em></h1>
        <p className="hero-description">Give every business and dispatch team a workspace of its own. Set up your business, invite your team, and prepare for shipments.</p>
        <Actions />
      </div>
      <div className="hero-photo">
        <img src="/images/dispatch-workspace.jpg" width="1480" height="833" alt="A dispatch team member labeling a parcel at a packing bench" fetchPriority="high" />
        <Link className="hero-photo-link" to="/features">
          <span className="feature-icon"><UsersRound aria-hidden size={20} /></span>
          <span><strong>Business &amp; team access</strong><small>Explore what’s available</small></span>
          <ArrowDownRight size={20} aria-hidden />
        </Link>
      </div>
    </section>
    <section className="marketing-section">
      <div className="marketing-wrap">
        <h2>Built around the work of dispatch.</h2>
        <div className="feature-grid">{features.slice(0, 3).map((feature) => <Feature key={feature.title} item={feature} />)}</div>
        <Link className="text-arrow" to="/features">Explore all features <ArrowRight size={17} aria-hidden /></Link>
      </div>
    </section>
    <section className="marketing-wrap marketing-finish">
      <h2>Start with your business.</h2>
      <Actions secondary={false} />
    </section>
  </>;
}

function Feature({ item }: { item: (typeof features)[number] }) {
  const Icon = item.icon;
  return <article className="feature-card">
    <div className="feature-head"><span className="feature-icon"><Icon size={22} aria-hidden /></span>
      <span className="shipping-tag">{item.current ? "Available" : "Planned"}</span></div>
    <h3>{item.title}</h3><p>{item.description}</p>
  </article>;
}

function Page({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <section className="marketing-wrap public-page">
    <h1>{title}</h1>
    {description && <p className="page-lede">{description}</p>}
    <div className="public-page-content">{children}</div>
  </section>;
}

function Body({ path }: { path: keyof typeof publicPages }) {
  switch (path) {
    case "/": return <Home />;
    case "/features": return <Page title="Tools for your dispatch team" description="Set up your business and team today. Shipping tools will appear as services are enabled.">
      <div className="feature-grid">{features.map((item) => <Feature key={item.title} item={item} />)}</div>
    </Page>;
    case "/how-it-works": return <Page title="Set up your shipping workspace" description="From your first account to a workspace your whole team can use.">
      <ol className="content-list">{onboarding.map(([title, description], index) => <li key={title}>
        <span className="step-marker">{index + 1}</span><div><h2>{title}</h2><p>{description}</p></div>
      </li>)}</ol><Actions secondary={false} />
    </Page>;
    case "/pricing": return <Page title="Pricing" description="Subscription plans and rates will appear here when they’re published.">
      <article className="feature-card content-narrow"><h2>Plan availability</h2>
        <p>Ask BrajMart about onboarding and availability for your business.</p>
        <Link className="text-arrow" to="/contact">Contact BrajMart <ArrowRight size={17} aria-hidden /></Link>
      </article>
    </Page>;
    case "/about": return <Page title="About BrajMart Shipping" description="A workspace for merchants and the teams that prepare, dispatch, and follow their parcels.">
      <div className="prose-block content-narrow"><h2>Designed for day-to-day dispatch</h2>
        <p>BrajMart Shipping brings business profiles and team access into the same workspace. A merchant can manage more than one business from one account, with access scoped to each business.</p>
        <h2>Where to start</h2><p>Create a workspace, invite your team, and check which services are available as the platform develops.</p>
        <Actions secondary={false} />
      </div>
    </Page>;
    case "/contact": return <Page title="Contact BrajMart" description="Ask about onboarding, account access, or service availability.">
      <div className="feature-card content-narrow">
        <span className="feature-icon"><Mail size={22} aria-hidden /></span>
        <h2>Email support</h2><p>Include your business name and a brief description of what you need.</p>
        <a className="text-arrow" href={contactLink}>{support} <ArrowRight size={17} aria-hidden /></a>
      </div>
    </Page>;
    case "/faq": return <Page title="Frequently asked questions" description="Find answers about business workspaces, team access, and shipping services.">
      <div className="faq-list content-narrow">{questions.map(([question, answer]) => <details key={question}>
        <summary>{question}<ChevronDown size={19} aria-hidden /></summary><p>{answer}</p>
      </details>)}</div>
    </Page>;
    case "/privacy": return <Page title="Privacy Policy" description="How BrajMart Shipping handles information in your account and business workspace.">
      <div className="prose-block content-narrow">
        <h2>Information you provide</h2><p>We use account information such as your name, email address and authentication details to manage access. A business workspace can also contain profile details, membership records and invitation information.</p>
        <h2>How the workspace uses information</h2><p>Account information supports authentication, verification, security and recovery. Business information supports workspace access and team administration. Authorized platform roles may access the business summaries and audit information needed for their assigned work.</p>
        <h2>Cookies and providers</h2><p>Session and security cookies keep you signed in and help protect account actions. Where configured, identity and email providers support sign-in and delivery of account messages.</p>
        <h2>Privacy enquiries</h2><p>Contact <a href={contactLink}>{support}</a> for questions about your information or account.</p>
      </div>
    </Page>;
    case "/terms": return <Page title="Terms and Conditions" description="Conditions for using the BrajMart Shipping workspace.">
      <div className="prose-block content-narrow">
        <h2>Accounts and workspaces</h2><p>Use current account and business information. Keep your sign-in credentials secure and invite only people authorized to work with your business.</p>
        <h2>Permitted use</h2><p>Use only the businesses and features you’re authorized to access. Respect the privacy of other users and use the workspace for lawful business activity.</p>
        <h2>Feature availability</h2><p>Registration lets you set up an account. Available services depend on your business status and configured services. Subscription and courier terms apply when those services are offered to your business.</p>
        <h2>Questions</h2><p>Contact <a href={contactLink}>{support}</a> with questions about use of the workspace.</p>
      </div>
    </Page>;
  }
}

export function PublicSite({ path }: { path: keyof typeof publicPages }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const location = useLocation();
  useEffect(() => {
    if (menu.current) menu.current.open = false;
  }, [location.pathname]);
  return <div className="marketing light-ui">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="marketing-header">
      <div className="marketing-wrap marketing-nav">
        <Brand />
        <nav className="desktop-marketing-nav" aria-label="Main navigation">
          {topLinks.map(([label, href]) => <NavLink key={href} to={href}>{label}</NavLink>)}
        </nav>
        <div className="desktop-marketing-actions">
          <Link to="/login">Sign in</Link><Link to="/register" className="shipping-button">Get started <ArrowRight size={16} aria-hidden /></Link>
        </div>
        <details ref={menu} className="mobile-marketing-nav" onKeyDown={(event) => {
          if (event.key === "Escape" && menu.current?.open) {
            menu.current.open = false;
            menu.current.querySelector("summary")?.focus();
          }
        }}>
          <summary><Menu size={21} aria-hidden /> Menu</summary>
          <nav aria-label="Mobile navigation">
            {mobileLinks.map(([label, href]) => <NavLink key={href} to={href}>{label}</NavLink>)}
          </nav>
        </details>
      </div>
    </header>
    <main id="main-content"><Body path={path} /></main>
    <footer className="marketing-footer">
      <div className="marketing-wrap footer-inner">
        <Brand />
        <nav aria-label="Footer navigation">{footerLinks
          .map(([label, href]) => <Link key={href} to={href}>{label}</Link>)}</nav>
      </div>
    </footer>
  </div>;
}
