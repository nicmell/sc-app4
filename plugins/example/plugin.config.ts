import { definePlugin } from "sclang-rpc-bridge/plugin";

export default definePlugin({
  id: "example",
  name: "sc_app_example",
  main: "main.scd",
  contributions: [{ id: "example.slider", slot: "panel", title: "Example", component: "./src/Slider.tsx" }],
  dev: { sclang: "127.0.0.1:57120", wsPort: 57131 },
});
