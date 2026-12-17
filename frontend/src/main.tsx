import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import "./styles/index.css";

class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="portal-gate light-ui">
      <p role="alert">The page could not load.</p>
      <button type="button" className="shipping-button" onClick={() => window.location.reload()}>Reload page</button>
    </main>;
  }
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const root = document.getElementById("root");
if (!root) throw new Error("Missing application mount element.");

const application = (
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppBoundary><App /></AppBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
if (root.dataset.publicPath === window.location.pathname) hydrateRoot(root, application);
else createRoot(root).render(application);
