import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { connectSclang, statusText, type Bridge, type Status } from "sc-app-plugin";
import { activatePlugins, loadPlugins, PluginSlot, type ActivePlugin } from "sc-app-plugin/host";

declare global {
  interface Window {
    /** The bridge of the page, which the dev command puts in it. */
    __SCLANG_RPC__?: Bridge;
  }
}

const connection = connectSclang(window.__SCLANG_RPC__);

const log: string[] = [];
const logListeners = new Set<(lines: string[]) => void>();

function notify(message: string, kind: "info" | "error" = "info") {
  log.push(kind === "error" ? `ERROR: ${message}` : message);
  for (const listener of [...logListeners]) listener([...log]);
}

/** The plugin that this dev server builds, loaded through its own manifest, as the app loads it. */
const plugins: Promise<ActivePlugin[]> = fetch("/mf-manifest.json")
  .then((response) => response.json() as Promise<{ name: string }>)
  .then(({ name }) =>
    loadPlugins([{ id: name, remote: name, manifest: "/mf-manifest.json" }], (entry, error) =>
      notify(`the plugin ${entry.id} is not available: ${error instanceof Error ? error.message : String(error)}`, "error"),
    ),
  )
  .then((loaded) => activatePlugins(loaded, connection, notify));

const page = { margin: 0, minHeight: "100vh", display: "flex", flexDirection: "column", background: "#24292e", color: "#e1e4e8" } as const;
const bar = { padding: "3px 10px", background: "#2f363d", font: "12px -apple-system, sans-serif" } as const;

/** The page of the dev server: the parcels of the plugin in the slot panel, the status of sclang and the messages. */
function DevPage() {
  const [status, setStatus] = useState<Status>({ state: "connecting" });
  const [active, setActive] = useState<ActivePlugin[]>([]);
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => connection.onStatus(setStatus), []);
  useEffect(() => {
    logListeners.add(setLines);
    return () => void logListeners.delete(setLines);
  }, []);
  useEffect(() => {
    void plugins.then(setActive);
  }, []);
  return (
    <div style={page}>
      <main className="panel" style={{ flex: 1 }}>
        <PluginSlot slot="panel" plugins={active} />
      </main>
      {lines.length > 0 && <pre className="output" style={{ margin: 0, padding: "6px 10px", font: "12px Menlo, monospace" }}>{lines.join("\n")}</pre>}
      <div className="status" style={bar}>
        {statusText(status)}
      </div>
    </div>
  );
}

document.body.style.margin = "0";
const root = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
createRoot(root).render(<DevPage />);
