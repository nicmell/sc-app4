import { definePlugin } from "sclang-rpc-plugin";
import mainScd from "../main.scd";

export default definePlugin({
  id: "example",
  contributions: [
    {
      id: "example.slider",
      slot: "panel",
      title: "Example",
      load: async () => {
        const [{ createParcel }, { default: Slider }] = await Promise.all([import("sclang-rpc-plugin/react"), import("./Slider")]);
        return createParcel(Slider);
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
});
