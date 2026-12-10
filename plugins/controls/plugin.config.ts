import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "controls",
  includePaths: ["sclang"],
  widgets: {
    "controls.freq": {
      slot: "panel",
      title: "Freq",
      component: async () => await import("./src/Freq.tsx"),
    },
    "controls.pan": {
      slot: "panel",
      title: "Pan",
      component: async () => await import("./src/Pan.tsx"),
    },
    "controls.gate": {
      slot: "panel",
      title: "Gate",
      component: async () => await import("./src/Gate.tsx"),
    },
  },
});
