import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "controls",
  includePaths: ["sclang"],
  widgets: {
    "controls.freq": {
      title: "Freq",
      component: async () => await import("./src/Freq.tsx"),
    },
    "controls.pan": {
      title: "Pan",
      component: async () => await import("./src/Pan.tsx"),
    },
    "controls.gate": {
      title: "Gate",
      component: async () => await import("./src/Gate.tsx"),
    },
  },
});
