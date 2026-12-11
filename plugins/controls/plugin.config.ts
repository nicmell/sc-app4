import { definePlugin, defineWidget } from "sclang-rpc-cli/plugin";

/** The fields of the spec of a control, with the names of ControlSpec. */
const specFields = {
  minval: { type: "number", optional: true },
  maxval: { type: "number", optional: true },
  step: { type: "number", min: 0, optional: true },
  warp: {
    type: "select",
    options: [
      { label: "lin", value: "lin" },
      { label: "exp", value: "exp" },
      { label: "sin", value: "sin" },
      { label: "cos", value: "cos" },
      { label: "amp", value: "amp" },
      { label: "db", value: "db" },
    ],
  },
  units: { type: "text" },
} as const;

const specDefaults = {
  minval: null,
  maxval: null,
  step: null,
  warp: "lin",
  units: "",
} as const;

export default definePlugin({
  id: "controls",
  widgets: {
    knob: defineWidget({
      title: "Knob",
      fields: {
        variable: { type: "variable" },
        label: { type: "text" },
        ...specFields,
      },
      defaultProps: { variable: "", label: "", ...specDefaults },
      component: async () => await import("./src/Knob.tsx"),
    }),
    fader: defineWidget({
      title: "Fader",
      fields: {
        variable: { type: "variable" },
        label: { type: "text" },
        ...specFields,
        orientation: {
          type: "select",
          options: [
            { label: "Horizontal", value: "horizontal" },
            { label: "Vertical", value: "vertical" },
          ],
        },
      },
      defaultProps: {
        variable: "",
        label: "",
        ...specDefaults,
        orientation: "horizontal",
      },
      component: async () => await import("./src/Fader.tsx"),
    }),
    "rocker-switch": defineWidget({
      title: "Rocker switch",
      fields: {
        variable: { type: "variable" },
        label: { type: "text" },
      },
      defaultProps: { variable: "", label: "" },
      component: async () => await import("./src/RockerSwitch.tsx"),
    }),
  },
});
