/// <reference types="@rsbuild/core/types" />

interface Window {
  /** The bridge of the page, from the Tauri app or from the dev server. */
  __SCLANG_RPC__?: import("sc-app-plugin").Bridge;
  /** The catalog of the plugins, from the Tauri app. */
  __SC_APP_PLUGINS__?: import("sc-app-plugin").CatalogEntry[];
}
