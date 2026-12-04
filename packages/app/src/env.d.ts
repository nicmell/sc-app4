/// <reference types="@rsbuild/core/types" />

interface Window {
  /** The bridge of the page, from the Tauri app or from the dev server. */
  __SCLANG_RPC__?: { url: string } | { error: string };
}
