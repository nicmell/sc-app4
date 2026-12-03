/// <reference types="vite/client" />

interface Window {
  /** The bridge of the page, from the Tauri app or from the Vite server. */
  __SCLANG_RPC__?: { url: string; token: string } | { error: string };
}
