// Compile-time checks of defineWidget: tsc checks them, nothing runs them.
import { definePlugin, defineWidget } from "../src/plugin.ts";

interface LevelProps {
  readonly level?: number | null;
  readonly rate?: "audio" | "control";
}

function Level({ level, rate }: LevelProps): string {
  return `${String(level)} ${String(rate)}`;
}

function Label({ text }: { readonly text: string }): string {
  return text;
}

export const config = definePlugin({
  id: "example",
  widgets: {
    level: defineWidget({
      title: "Level",
      fields: {
        level: { type: "number", min: 0, optional: true },
        rate: {
          type: "select",
          options: [
            { label: "Audio", value: "audio" },
            { label: "Control", value: "control" },
          ],
        },
      },
      defaultProps: { level: null, rate: "audio" },
      component: async () => await Promise.resolve({ default: Level }),
    }),
    label: defineWidget({
      title: "Label",
      fields: { text: { type: "text" } },
      defaultProps: { text: "a label" },
      component: async () => await Promise.resolve({ default: Label }),
    }),
  },
});

export const wrongDefault = defineWidget({
  title: "Level",
  // @ts-expect-error: a default prop must have the type of its prop
  defaultProps: { level: "1" },
  component: async () => await Promise.resolve({ default: Level }),
});

export const unknownField = defineWidget({
  title: "Level",
  // @ts-expect-error: a field must name a prop of the component
  fields: { gain: { type: "number" } },
  component: async () => await Promise.resolve({ default: Level }),
});
