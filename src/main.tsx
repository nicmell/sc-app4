import React from "react";
import ReactDOM from "react-dom/client";
import { SclangRpcProvider } from "sclang-rpc/react";
import App from "./App";
import { pluginService } from "./connection";
import "./lsp";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SclangRpcProvider service={pluginService}>
      <App />
    </SclangRpcProvider>
  </React.StrictMode>,
);
