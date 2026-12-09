import "../src/styles.css";
import "../src/fonts.css";
import "./demo.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App.tsx";

const container = document.querySelector("#root");
if (!container) {
  throw new Error("the page has no #root element");
}
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
