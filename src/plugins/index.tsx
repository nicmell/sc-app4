import { useEffect, useState } from "react";
import { connection } from "../connection";
import { appendOutput } from "../output";
import { activatePlugins, loadPlugins, type ActivePlugin } from "./load";
import { PluginSlot } from "./ParcelHost";

// The plugins load and activate once per page: a hot update of this module would activate them again.
import.meta.webpackHot?.decline();

function notify(message: string, kind: "info" | "error" = "info") {
  appendOutput(`${kind === "error" ? "ERROR: " : ""}${message}\n`);
}

/** The messages of the plugins that did not load. */
const failures: string[] = [];

/** The plugins of the catalog that the Tauri app puts in the page. */
const plugins: Promise<ActivePlugin[]> = loadPlugins(window.__SC_APP_PLUGINS__ ?? [], (entry, error) => {
  const message = `the plugin ${entry.id} is not available: ${error instanceof Error ? error.message : String(error)}`;
  failures.push(message);
  notify(message, "error");
}).then((loaded) => activatePlugins(loaded, connection, notify));

/** The contributions of the plugins to the panel, and the plugins that did not load. */
export default function PluginPanel() {
  const [active, setActive] = useState<ActivePlugin[] | undefined>();
  useEffect(() => {
    let mounted = true;
    void plugins.then((loaded) => mounted && setActive(loaded));
    return () => {
      mounted = false;
    };
  }, []);
  if (!active) return null;
  return (
    <>
      {failures.map((failure) => (
        <div key={failure} role="alert" className="plugin-failure">
          {failure}
        </div>
      ))}
      <PluginSlot slot="panel" plugins={active} />
    </>
  );
}
