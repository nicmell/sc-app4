/// <reference types="@rsbuild/core/types" />

interface Window {
  /** The bridge of the page of a plugin alone, which pluginSclangRpc puts in its index.html. */
  __SCLANG_RPC__?: import("sclang-rpc").Bridge;
}
