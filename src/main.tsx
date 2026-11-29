import { invoke, isTauri } from "@tauri-apps/api/core";
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Library from "./library";
import Reader from "./reader";
import "./style.css";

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
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Library />} />
        <Route path="/read/:id" element={<Reader />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
