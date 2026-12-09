import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as sclangRpc from "sclang-rpc";
import * as sclangRpcReact from "sclang-rpc/react";
import { SHARED_GLOBAL } from "sclang-rpc-bridge/plugin";
import * as uiComponents from "ui-components";

import type { SharedModule } from "sclang-rpc-bridge/plugin";

/** The modules of the page that the libraries of the plugins take, by name. */
const modules: Record<SharedModule, object> = {
  react: React,
  "react-dom": ReactDOM,
  "react-dom/client": ReactDOMClient,
  "react/jsx-runtime": jsxRuntime,
  "sclang-rpc": sclangRpc,
  "sclang-rpc/react": sclangRpcReact,
  "ui-components": uiComponents,
};

/** Puts the shared modules in the registry where the libraries of the plugins find them. */
export function shareModules(): void {
  (globalThis as Record<string, unknown>)[SHARED_GLOBAL] = modules;
}
