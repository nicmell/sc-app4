import { definePlugin } from "sclang-rpc-bridge/plugin";

export default definePlugin({
  id: "example",
  includePaths: ["sclang"],
  widgets: [
    {
      id: "example.freq",
      slot: "panel",
      title: "Freq",
      component: "./src/Freq.tsx",
    },
    {
      id: "example.pan",
      slot: "panel",
      title: "Pan",
      component: "./src/Pan.tsx",
    },
    {
      id: "example.gate",
      slot: "panel",
      title: "Gate",
      component: "./src/Gate.tsx",
    },
    {
      id: "example.scope",
      slot: "panel",
      title: "Scope",
      component: "./src/Scope.tsx",
    },
  ],
});
