import { definePlugin } from "sclang-rpc-bridge/plugin";

export default definePlugin({
  id: "example",
  main: "main.scd",
  widgets: [{ id: "example.slider", slot: "panel", title: "Example", component: "./src/Slider.tsx" }],
});
