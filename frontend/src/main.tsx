import React from "react";
import { createRoot } from "react-dom/client";
import Library from "./library";
import "./style.css";

const container = document.getElementById("root");

const root = createRoot(container!);

root.render(
  <React.StrictMode>
    <Library />
  </React.StrictMode>,
);
