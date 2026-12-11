import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage } from "sclang-rpc";
import {
  Alert,
  AlertDescription,
  ToggleGroup,
  ToggleGroupItem,
} from "ui-components";

import { appendOutput } from "../output.ts";

import { EditView } from "./edit/EditView.tsx";
import { LayoutView } from "./LayoutView.tsx";
import { defaultLayout, registryOf } from "./registry.ts";
import {
  createSaver,
  loadLayout,
  loadStore,
  SAVE_DELAY,
  saveStore,
  setStoreAside,
} from "./store.ts";

import type { LoadedPlugin } from "../plugins/load.ts";
import type { LayoutData } from "./model.ts";
import type { Saver, StoredLayout } from "./store.ts";
import type { ReactElement } from "react";
import "./layout.css";

// The layout loads once per page: a hot update of this module would load it again.
import.meta.webpackHot?.decline();

/** The layout of layout.json, read once per page. */
const stored: Promise<StoredLayout> = (async () => {
  try {
    return await loadLayout({
      load: async () => await loadStore("layout"),
      setAside: async () => {
        await setStoreAside("layout");
      },
    });
  } catch (error) {
    return {
      layout: null,
      error: `the layout is not available: ${errorMessage(error)}`,
    };
  }
})();

/** A function that writes a text of the layout. It reports its own failures and never rejects. */
type Write = (text: string) => Promise<void>;

/** Writes `text` to layout.json, and shows a failure in the output. */
async function writeLayout(text: string): Promise<void> {
  try {
    await saveStore("layout", text);
  } catch (error) {
    appendOutput(`ERROR: cannot save the layout: ${errorMessage(error)}\n`);
  }
}

/** The saver of each write function: one per page for `writeLayout`. */
const savers = new WeakMap<Write, Saver>();

function saverOf(write: Write): Saver {
  const known = savers.get(write);
  if (known) {
    return known;
  }
  const saver = createSaver(write, SAVE_DELAY);
  savers.set(write, saver);
  return saver;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    void saverOf(writeLayout).flush();
  }
});

/** What the panel does: show the layout, or edit it. */
type Mode = "run" | "edit";

function isMode(value: unknown): value is Mode {
  return value === "run" || value === "edit";
}

/**
 * The panel of the layout: the stored layout, else the default layout of `plugins`, with a switch between the run mode
 * and the edit mode. Each change by the user goes to the saver of `write`.
 */
export function LayoutPanel({
  plugins,
  write = writeLayout,
}: {
  readonly plugins: LoadedPlugin[];
  readonly write?: Write | undefined;
}): ReactElement | null {
  const registry = useMemo(() => registryOf(plugins), [plugins]);
  const saver = useMemo(() => saverOf(write), [write]);
  const [state, setState] = useState<{
    data: LayoutData;
    error: string | undefined;
  }>();
  const [mode, setMode] = useState<Mode>("run");
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    const show = async () => {
      const { layout, error } = await stored;
      if (mounted) {
        setState({ data: layout ?? defaultLayout(registry), error });
      }
    };
    // stored never rejects: its failure is its error.
    void show();
    return () => {
      mounted = false;
    };
  }, [registry]);
  const change = useCallback(
    (data: LayoutData) => {
      setState((current) => current && { ...current, data });
      saver.save(JSON.stringify(data, null, 2));
    },
    [saver],
  );
  if (!state) {
    return null;
  }
  return (
    <div className="layout-panel">
      <header className="layout-header">
        <ToggleGroup
          aria-label="Mode"
          variant="outline"
          size="sm"
          value={[mode]}
          onValueChange={(values) => {
            const [next] = values;
            if (!isMode(next)) {
              return;
            }
            setMode(next);
            if (next === "run") {
              setSelected(null);
              // The saver reports its own failures.
              void saver.flush();
            }
          }}
        >
          <ToggleGroupItem value="run">Run</ToggleGroupItem>
          <ToggleGroupItem value="edit">Edit</ToggleGroupItem>
        </ToggleGroup>
      </header>
      {state.error === undefined ? null : (
        <Alert variant="destructive" className="plugin-failure">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      <div className="layout-body">
        {mode === "edit" ? (
          <EditView
            data={state.data}
            registry={registry}
            selected={selected}
            onSelect={setSelected}
            onChange={change}
          />
        ) : (
          <div className="layout-canvas">
            <LayoutView data={state.data} registry={registry} />
          </div>
        )}
      </div>
    </div>
  );
}
