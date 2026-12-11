import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "template",
  widgets: {
    widget: {
      title: "Template",
      component: async () => await import("./src/Widget.tsx"),
    },
  },
});
