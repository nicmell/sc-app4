import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "template",
  widgets: {
    "template.widget": {
      slot: "panel",
      title: "Template",
      component: async () => await import("./src/Widget.tsx"),
    },
  },
});
