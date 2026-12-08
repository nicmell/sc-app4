import React from "react";
import {createRoot} from "react-dom/client";
import { SclangRpcProvider } from "sclang-rpc/react";
import App from "./App";
import { pluginService } from "./connection";
import "./lsp";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <SclangRpcProvider service={pluginService}>
      <App />
    </SclangRpcProvider>
  </React.StrictMode>,
);
