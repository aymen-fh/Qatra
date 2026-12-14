import { ToastHost } from "@qatra/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./index.css";
import "@qatra/ui/src/design.css";
import "./theme.css";

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } } });
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}><ToastHost><BrowserRouter><App /></BrowserRouter></ToastHost></QueryClientProvider>
  </React.StrictMode>,
);
