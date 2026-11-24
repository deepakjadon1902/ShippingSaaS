import { lazy, Suspense } from "react";
import { useLocation } from "react-router";
import { PublicSite } from "./pages/marketing/PublicSite";
import { marketingPath, SiteMetadata } from "./pages/marketing/metadata";

const ApplicationRoutes = lazy(() => import("./ApplicationRoutes"));

export function App() {
  const publicPath = marketingPath(useLocation().pathname);
  return <>
    <SiteMetadata />
    {publicPath ? <PublicSite path={publicPath} /> : <Suspense fallback={
      <main className="portal-gate light-ui"><p role="status">Loading page…</p></main>
    }><ApplicationRoutes /></Suspense>}
  </>;
}
