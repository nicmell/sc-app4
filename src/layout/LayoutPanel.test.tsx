import assert from "node:assert/strict";

import { afterEach, test } from "@rstest/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { LayoutPanel } from "./LayoutPanel.tsx";
import { parseLayout } from "./model.ts";

import type { LoadedPlugin } from "../plugins/load.ts";
import type { ReactElement } from "react";

afterEach(() => {
  cleanup();
});

/** Resolves once the promises that wait now have run, and the timers of 0 ms too. */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function Label(): ReactElement {
  return <p>a label</p>;
}

/** The plugin `a`, with the widget `label`. */
const plugins: LoadedPlugin[] = [
  {
    entry: { id: "a", url: "http://127.0.0.1:57131/plugins/a/" },
    widgets: {
      label: {
        title: "Label",
        fields: {},
        defaultProps: {},
        component: async () => await Promise.resolve({ default: Label }),
      },
    },
  },
];

test("leaving the edit mode saves a change that waits", async () => {
  const writes: string[] = [];
  render(
    <LayoutPanel
      plugins={plugins}
      write={async (text) => {
        writes.push(text);
        await Promise.resolve();
      }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.pointerDown(await screen.findByText("a label"));
  const [remove] = await screen.findAllByRole("button", { name: "Delete" });
  assert.ok(remove);
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  await settle();
  assert.equal(writes.length, 1);
  assert.deepEqual(parseLayout(writes[0] ?? "").content, []);
});
