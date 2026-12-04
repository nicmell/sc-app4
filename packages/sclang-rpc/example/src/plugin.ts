import { SDK_VERSION, type PluginDefinition } from "sc-app-plugin";

const plugin: PluginDefinition = {
  id: "example",
  sdkVersion: SDK_VERSION,
  contributions: [
    {
      id: "example.panel",
      slot: "panel",
      title: "Example",
      load: async () => {
        const [{ reactParcel }, { default: Ready }] = await Promise.all([import("sc-app-plugin/react"), import("./Ready")]);
        return reactParcel(Ready);
      },
    },
  ],
};

export default plugin;
