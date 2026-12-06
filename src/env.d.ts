/// <reference types="@rsbuild/core/types" />

interface Window {
  /** The bridge of the page, from the Tauri app. */
  __SCLANG_RPC__?: import("sclang-rpc").Bridge;
  /** The URL of the list of the plugins on the server of the app, from the Tauri app. */
  __SC_APP_PLUGINS_URL__?: string | null;
}
