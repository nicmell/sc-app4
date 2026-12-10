import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as sclangRpc from "sclang-rpc";
import sclangRpcPackage from "sclang-rpc/package.json";
import * as sclangRpcReact from "sclang-rpc/react";
import * as uiComponents from "ui-components";
import uiComponentsPackage from "ui-components/package.json";

import type { ShareArgs } from "@module-federation/runtime/types";
import type { SharedModule } from "sclang-rpc-cli/plugin";

/** The modules of the page that the libraries of the plugins share, by name, each with the version of its package. */
const modules: Record<SharedModule, { module: object; version: string }> = {
  react: { module: React, version: React.version },
  "react-dom": { module: ReactDOM, version: ReactDOM.version },
  "react-dom/client": { module: ReactDOMClient, version: ReactDOM.version },
  "react/jsx-runtime": { module: jsxRuntime, version: React.version },
  "sclang-rpc": { module: sclangRpc, version: sclangRpcPackage.version },
  "sclang-rpc/react": {
    module: sclangRpcReact,
    version: sclangRpcPackage.version,
  },
  "ui-components": {
    module: uiComponents,
    version: uiComponentsPackage.version,
  },
};

/**
 * The shared modules of the page, for the runtime of Module Federation: each library takes the one copy of the page.
 * Why a library requires no version: docs/plugins.md, the shared modules.
 */
export function sharedModules(): Record<string, ShareArgs> {
  return Object.fromEntries(
    Object.entries(modules).map(([name, { module, version }]) => [
      name,
      {
        version,
        lib: () => module,
        shareConfig: { singleton: true, requiredVersion: false },
      },
    ]),
  );
}
