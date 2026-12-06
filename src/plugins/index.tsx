import { useEffect, useState } from "react";
import { connection } from "../connection";
import { appendOutput } from "../output";
import { loadPlugins, type LoadedPlugin } from "./load";
import { evaluateMains } from "./mains";
import { PluginSlot } from "./PluginSlot";

// The plugins load once per page: a hot update of this module would load them, and evaluate their main, again.
import.meta.webpackHot?.decline();

/** The messages of the plugins that did not load. */
const failures: string[] = [];

/** The plugins of the plugins folder, which the Tauri app lists in the page. */
const plugins: Promise<LoadedPlugin[]> = loadPlugins(window.__SC_APP_PLUGINS__ ?? [], (entry, error) => {
  const message = `the plugin ${entry.id} is not available: ${error instanceof Error ? error.message : String(error)}`;
  failures.push(message);
  appendOutput(`ERROR: ${message}\n`);
});

void plugins.then((loaded) =>
  evaluateMains(loaded, connection, (entry, error) => {
    const message = error instanceof Error ? error.message : String(error);
    appendOutput(`ERROR: the main of ${entry.id}: ${message.replace(/^ERROR: /, "")}\n`);
  }),
);

/** The contributions of the plugins to the panel, and the plugins that did not load. */
export default function PluginPanel() {
  const [loaded, setLoaded] = useState<LoadedPlugin[] | undefined>();
  useEffect(() => {
    let mounted = true;
    void plugins.then((value) => mounted && setLoaded(value));
    return () => {
      mounted = false;
    };
  }, []);
  if (!loaded) return null;
  return (
    <>
      {failures.map((failure) => (
        <div key={failure} role="alert" className="plugin-failure">
          {failure}
        </div>
      ))}
      <PluginSlot slot="panel" plugins={loaded} />
    </>
  );
}
