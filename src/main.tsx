// Before App.css, so that App.css wins where both style :root.
import "ui-components/styles.css";
import React from "react";
import { createRoot } from "react-dom/client";
import { statusLight, statusText } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";

import { loaderText } from "./sclang-events.ts";
import { sclangState, started } from "./sclang.ts";
import Shell from "./Shell.tsx";

import type { Status } from "sclang-rpc";

const container = document.querySelector("#root");
if (!container) {
  throw new Error("the page has no #root element");
}
const root = createRoot(container);

/** The window of the start of sclang, inside Tauri: the loader over the editor and the panel, and the output panel. */
function renderStart() {
  const sclang = sclangState();
  const status: Status =
    sclang.state === "failed"
      ? { state: "failed", message: sclang.message }
      : { state: "connecting" };
  root.render(
    <Shell
      status={statusText(status)}
      light={statusLight(status)}
      loading={loaderText(sclang)}
      busy={sclang.state === "starting"}
    />,
  );
}

if (sclangState().state !== "outside") {
  renderStart();
}

/**
 * Renders the app after the start of sclang. The modules that connect to sclang load after the start, so the page
 * never greets the sclang that the start stops. After a failed start they never load: whatever answers on the port of
 * sclang is not the sclang of the app.
 */
async function renderApp(): Promise<void> {
  await started;
  if (sclangState().state === "failed") {
    renderStart();
    return;
  }
  const [{ default: App }, { pluginService }] = await Promise.all([
    import("./App.tsx"),
    import("./connection.ts"),
    import("./lsp.ts"),
  ]);
  root.render(
    <React.StrictMode>
      <SclangRpcProvider service={pluginService}>
        <App />
      </SclangRpcProvider>
    </React.StrictMode>,
  );
}

// started never rejects, and an import that fails shows in the console.
void renderApp();
