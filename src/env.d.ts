/// <reference types="@rsbuild/core/types" />

import type { Bridge } from "sclang-rpc";

declare global {
  /** The bridge of the page, from the Tauri app. */
  var __SCLANG_RPC__: Bridge | undefined;
  /** The URL of the list of the plugins on the server of the app, from the Tauri app. */
  var __SC_APP_PLUGINS_URL__: string | null | undefined;
}
