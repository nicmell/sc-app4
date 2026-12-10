import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "displays",
  includePaths: ["sclang"],
  widgets: {
    "displays.scope": {
      slot: "panel",
      title: "Scope",
      component: async () => await import("./src/Scope.tsx"),
    },
  },
});
