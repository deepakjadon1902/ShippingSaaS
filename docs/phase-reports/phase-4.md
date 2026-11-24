# Phase 4 report · Public website and portal foundations

18 November 2026

## Public website

Built a responsive marketing site with original logistics photography, a consistent BrajMart Shipping brand, descriptive feature and onboarding content, and keyboard-accessible mobile navigation. Its production build prerenders all nine public pages and includes per-route titles, descriptions, canonical URLs, a sitemap and robots instructions.

| Route | Page |
| --- | --- |
| `/` | Home |
| `/features` | Available business and team features and planned shipping workflows |
| `/how-it-works` | Account and team onboarding |
| `/pricing` | Plan availability and contact route |
| `/about` | BrajMart Shipping and its intended users |
| `/contact` | BrajMart support email |
| `/faq` | Expandable questions and answers |
| `/privacy`, `/terms` | Privacy Policy and Terms and Conditions |
| `/login`, `/register` | Existing sign-in and registration |
| `/status` | Existing live service and database health screen |

The contact page opens a mail draft addressed to BrajMart’s published support inbox. The site distinguishes implemented features from planned shipping, tracking and courier capabilities. Pricing can show availability while the subscription model is pending. [BrajMart Help Center](https://www.brajmart.com/help-center)

## Client workspace

The workspace uses `/app` for Overview and dedicated routes for `orders`, `shipments`, `create-shipment`, `imports`, `tracking`, `labels`, `reports`, `team`, `billing`, `settings`, and `profile`. The shell shows the current user, business and role, with a sidebar, breadcrumbs and mobile menu. Team and Settings reuse the real Phase 3 roster, invitations and profile tools. Changing businesses updates the selected tenant on the server-side session, cancels old tenant queries and withholds page content while selection is in progress. A missing or inaccessible business shows the selector/onboarding state. Pending businesses keep their profile and team access while their applicable operational permissions remain unavailable.

## Platform administration

The separate `/admin` shell shows the platform identity and permission-scoped sidebar. It contains Overview, Businesses, Business Approvals, Plans, Courier Providers, Service Assignments, Subscriptions, Payments, Shipment Monitoring, Failed Jobs, Support, Audit Logs and Platform Settings. The Businesses directory and Audit Logs read real protected records. The other pages show foundational empty states. The support administrator has a limited business view. Tenant ownership grants no platform access.

## Authorization and API

The portals reuse the Phase 2 session and CSRF mechanisms, `GET /auth/me`, `POST /auth/logout`, and the Phase 3 tenant selection, business, membership and invitation endpoints. Admin records use existing `GET /platform/tenants` and `GET /platform/audit`. Phase 4 adds `GET /api/v1/platform/me` to obtain the current platform role and its permission codes through the existing platform authorization helper. Portal access decisions and the backend API remain independently enforced. Phase 4 adds no schema changes, source database records or dependencies.

## Layout and components

Added a light marketing design with a forest-green workspace and a slate-blue administration treatment. Shared components cover the brand, buttons, headings, breadcrumbs, permission-aware navigation, status and error panels, and scrollable tables. Desktop keeps navigation in a sidebar. Tablet and mobile use compact, keyboard-operable menus. The business selector and profile are rendered using TanStack Query and the single typed Fetch client. The public entry loads separately from the account and portal routes.

## Checks and browser evidence

| Check | Result |
| --- | --- |
| Frontend build, TypeScript, lint | Passed. Verified nine prerendered routes and sitemap entries, the noindex SPA entry and the included rewrite file. Vite emitted pre-existing Zod comment-annotation warnings. |
| Backend build, TypeScript, lint | Passed, including Prisma Client generation. |
| Foundation tests | 10 backend and five frontend results passed. |
| MariaDB regressions | 11 identity, eight tenancy and one database foundation result passed. The tenancy suite verified anonymous and merchant denial of platform identity, support permissions, and the super-admin role alongside the Phase 3 isolation cases. |
| Chrome | 11 passed on the final run, including seven Phase 1–3 regressions and four Phase 4 scenarios. Verified all nine public pages, page metadata, keyboard and mobile navigation, anonymous deep-link redirects, live switch and refresh, no old tenant profile in the new workspace, pending-business restrictions, logout, expiry, and platform role checks. |

The checks used a built Vite frontend, the compiled Express backend and local MariaDB 11.8.9. The tested authentication, session, tenant and platform flows from Phases 1–3 remain functional. Operational screens contain no fabricated metrics or shipment records.

- Public website on [desktop](phase-4-evidence/public-desktop.png) and [mobile](phase-4-evidence/public-mobile.png).
- Client portal [Shipments foundation](phase-4-evidence/client-desktop.png) and [mobile team page](phase-4-evidence/client-mobile.png).
- Platform portal [business directory](phase-4-evidence/admin-desktop.png).

## Remaining items

Published subscription plans and shipping operations enter later phases. The contact page uses an email link. The Privacy Policy and Terms pages use the current implementation as their basis and need operator review before production publication. Live provider tests and Hostinger HTTPS, production build settings and route fallback remain pending. Phase 5 awaits explicit approval.
