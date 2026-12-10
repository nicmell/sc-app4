import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as sclangRpc from "sclang-rpc";
import * as sclangRpcReact from "sclang-rpc/react";
import * as uiComponents from "ui-components";

import type { ShareArgs } from "@module-federation/runtime/types";
import type { SharedModule } from "sclang-rpc-cli/plugin";

/** The modules of the page that the libraries of the plugins share, by name. */
const modules: Record<SharedModule, object> = {
  react: React,
  "react-dom": ReactDOM,
  "react-dom/client": ReactDOMClient,
  "react/jsx-runtime": jsxRuntime,
  "sclang-rpc": sclangRpc,
  "sclang-rpc/react": sclangRpcReact,
  "ui-components": uiComponents,
};

/**
 * The shared modules of the page, for the runtime of Module Federation: each library takes the one copy of the page.
 * Why they have no version: docs/plugins.md, the shared modules.
 */
export function sharedModules(): Record<string, ShareArgs> {
  return Object.fromEntries(
    Object.entries(modules).map(([name, module]) => [
      name,
      {
        lib: () => module,
        shareConfig: { singleton: true, requiredVersion: false },
      },
    ]),
  );
}
