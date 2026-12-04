import { SDK_VERSION, type PluginDefinition } from "sc-app-plugin";
import mainScd from "../main.scd";

const plugin: PluginDefinition = {
  id: "example",
  sdkVersion: SDK_VERSION,
  contributions: [
    {
      id: "example.slider",
      slot: "panel",
      title: "Example",
      load: async () => {
        const [{ reactParcel }, { default: Slider }] = await Promise.all([import("sc-app-plugin/react"), import("./Slider")]);
        return reactParcel(Slider);
      },
    },
  ],
  activate(host) {
    host.sclang.onReady((ready) => {
      if (!ready) return;
      host.sclang
        .request("eval", { code: mainScd })
        .catch((error: Error) => host.notify(`the example plugin could not run main.scd: ${error.message}`, "error"));
    });
  },
};

export default plugin;
