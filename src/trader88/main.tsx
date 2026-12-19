/**
 * Entry point for the ADA Trader window (trader88.html), opened from ClickyX
 * when ADA Trader mode is on.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../i18n";
import "../styles/theme.css";
import TraderApp from "./TraderApp";
import "./trader88.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false } },
});

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <TraderApp />
      </QueryClientProvider>
    </StrictMode>,
  );
}
