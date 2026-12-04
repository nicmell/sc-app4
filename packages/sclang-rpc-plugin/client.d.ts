/// <reference types="@rsbuild/core/types" />

declare module "*.scd" {
  /** The sclang code of the file. */
  const code: string;
  export default code;
}

declare module "sclang-rpc-plugin/definition" {
  /** The PluginDefinition that pluginSclangRpc generates from plugin.config.ts. */
  const plugin: import("sclang-rpc-plugin").PluginDefinition;
  export default plugin;
}

interface Window {
  /** The bridge of the page of a plugin alone, which pluginSclangRpc puts in its index.html. */
  __SCLANG_RPC__?: import("sclang-rpc").Bridge;
}
