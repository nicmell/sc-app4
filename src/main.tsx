import React from "react";
import { createRoot } from "react-dom/client";
import { statusText } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";

import { sclangState, started } from "./sclang";
import { loaderText } from "./sclang-events";
import Shell from "./shell";

const root = createRoot(document.querySelector("#root")!);

/** The window of the start of sclang, inside Tauri: the loader over the editor and the panel, and the output panel. */
function renderStart() {
  const sclang = sclangState();
  const status =
    sclang.state === "failed"
      ? statusText({ state: "failed", message: sclang.message })
      : statusText({ state: "connecting" });
  root.render(
    <Shell
      status={status}
      loading={loaderText(sclang)}
      busy={sclang.state === "starting"}
    />,
  );
}

if (sclangState().state !== "outside") {
  renderStart();
}

// The modules that connect to sclang load after the start, so the page never greets the sclang that the start stops.
// After a failed start they never load: whatever answers on the port of sclang is not the sclang of the app.
void started.then(async () => {
  if (sclangState().state === "failed") {
    renderStart();
    return;
  }
  const [{ default: App }, { pluginService }] = await Promise.all([
    import("./app"),
    import("./connection"),
    import("./lsp"),
  ]);
  root.render(
    <React.StrictMode>
      <SclangRpcProvider service={pluginService}>
        <App />
      </SclangRpcProvider>
    </React.StrictMode>,
  );
});
