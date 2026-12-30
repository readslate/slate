import { invoke, isTauri } from "@tauri-apps/api/core";
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Workspace from "./library";
import Reader from "./reader";
import { applyInitialTheme, ThemeProvider } from "./lib/theme";
import "./style.css";

applyInitialTheme();

if (isTauri()) {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || !/^(https?:|mailto:)/i.test(link.getAttribute("href") ?? "")) return;
    event.preventDefault();
    void invoke("open_article_link", { url: link.href }).catch(console.error);
  });
}

const container = document.getElementById("root")!;

const root = createRoot(container);

root.render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Workspace />}>
            <Route index element={null} />
            <Route path="/library" element={null} />
            <Route path="/read/:id" element={<Reader />} />
            <Route path="/archive" element={null} />
            <Route path="/archive/read/:id" element={<Reader />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>,
);
