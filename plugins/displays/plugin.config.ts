import { definePlugin, defineWidget } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "displays",
  includePaths: ["sclang"],
  widgets: {
    "displays.scope": defineWidget({
      title: "Scope",
      fields: {
        numChannels: {
          type: "number",
          min: 1,
          max: 128,
          step: 1,
          optional: true,
        },
        index: { type: "number", min: 0, step: 1 },
        bufsize: { type: "number", min: 128, step: 1 },
        zoom: { type: "number" },
        rate: {
          type: "select",
          options: [
            { label: "Audio", value: "audio" },
            { label: "Control", value: "control" },
          ],
        },
      },
      defaultProps: {
        numChannels: null,
        index: 0,
        bufsize: 4096,
        zoom: 1,
        rate: "audio",
      },
      component: async () => await import("./src/Scope.tsx"),
    }),
  },
});
