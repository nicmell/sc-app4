import React from "react";
import { createRoot } from "react-dom/client";
import { statusText } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";
import { sclangState, started } from "./sclang";
import { loaderText } from "./sclangEvents";
import Shell from "./Shell";

const root = createRoot(document.getElementById("root")!);
const loading = loaderText(sclangState());
if (loading !== undefined) root.render(<Shell status={statusText({ state: "connecting" })} loading={loading} busy />);

// The modules that connect to sclang load after the start, so the page never greets the sclang that the start stops.
void started.then(async () => {
  const [{ default: App }, { pluginService }] = await Promise.all([import("./App"), import("./connection"), import("./lsp")]);
  root.render(
    <React.StrictMode>
      <SclangRpcProvider service={pluginService}>
        <App />
      </SclangRpcProvider>
    </React.StrictMode>,
  );
});
