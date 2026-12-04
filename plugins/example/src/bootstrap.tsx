import "./global.css";
import { createRoot } from "react-dom/client";
import { connectSclang, createSclangService } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";
import App from "./App";
import plugin from "./plugin.config";

// Only the index.html of the plugin loads this module: inside the app, #root is the root of the app.
const connection = connectSclang(window.__SCLANG_RPC__);
const sclang = createSclangService(connection);
void plugin.activate?.({
  apiVersion: 1,
  sclang,
  notify: (message, kind) => (kind === "error" ? console.error(message) : console.log(message)),
});

createRoot(document.getElementById("root")!).render(
  <SclangRpcProvider service={sclang}>
    <App connection={connection} />
  </SclangRpcProvider>,
);
