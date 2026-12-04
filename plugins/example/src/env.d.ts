/// <reference types="@rsbuild/core/types" />

declare module "*.scd" {
  const code: string;
  export default code;
}

interface Window {
  /** The bridge of the page of the plugin alone, which pluginSclangRpc puts in index.html. */
  __SCLANG_RPC__?: import("sclang-rpc").Bridge;
}
