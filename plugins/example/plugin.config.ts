import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "example",
  includePaths: ["sclang"],
  widgets: {
    "example.freq": {
      slot: "panel",
      title: "Freq",
      component: async () => await import("./src/Freq.tsx"),
    },
    "example.pan": {
      slot: "panel",
      title: "Pan",
      component: async () => await import("./src/Pan.tsx"),
    },
    "example.gate": {
      slot: "panel",
      title: "Gate",
      component: async () => await import("./src/Gate.tsx"),
    },
    "example.scope": {
      slot: "panel",
      title: "Scope",
      component: async () => await import("./src/Scope.tsx"),
    },
  },
});
