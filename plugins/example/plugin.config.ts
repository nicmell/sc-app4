import { definePlugin } from "sclang-rpc-bridge/plugin";

export default definePlugin({
  id: "example",
  includePaths: ["sclang"],
  widgets: [
    {
      id: "example.slider",
      slot: "panel",
      title: "Example",
      component: "./src/Slider.tsx",
    },
    {
      id: "example.scope",
      slot: "panel",
      title: "Scope",
      component: "./src/Scope.tsx",
    },
  ],
});
