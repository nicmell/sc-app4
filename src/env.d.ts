/// <reference types="@rsbuild/core/types" />

interface Window {
  /** The bridge of the page, from the Tauri app. */
  __SCLANG_RPC__?: import("sclang-rpc").Bridge;
  /** The catalog of the plugins, from the Tauri app. */
  __SC_APP_PLUGINS__?: import("sclang-rpc-bridge/plugin").CatalogEntry[];
}
