import { Component, lazy, Suspense, useState } from "react";

import type { LoadedPlugin } from "./load";
import type { ReactNode } from "react";
import type { Widget, SlotId } from "sclang-rpc-bridge/plugin";

/** Shows the error of a widget in its place: an error of its load, or of its render. */
class WidgetBoundary extends Component<
  { title: string; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override async render() {
    const { error } = this.state;
    if (!error) {
      return await this.props.children;
    }
    return (
      <div role="alert" className="plugin-failure">
        {this.props.title} is not available: {error.message}
      </div>
    );
  }
}

/** The component of `widget`, which loads when the slot first shows it. */
function WidgetView({ widget }: { readonly widget: Widget }) {
  const [Loaded] = useState(() => lazy(async () => await widget.load()));
  return (
    <WidgetBoundary title={widget.title}>
      <div data-plugin={widget.id}>
        <Suspense fallback={null}>
          <Loaded />
        </Suspense>
      </div>
    </WidgetBoundary>
  );
}

/** The components of every widget of `plugins` to `slot`. */
export function PluginSlot({
  slot,
  plugins,
}: {
  readonly slot: SlotId;
  readonly plugins: LoadedPlugin[];
}) {
  return (
    <>
      {plugins.flatMap((plugin) =>
        plugin.definition.widgets
          .filter((widget) => widget.slot === slot)
          .map((widget) => (
            <WidgetView
              key={`${plugin.entry.id}/${widget.id}`}
              widget={widget}
            />
          )),
      )}
    </>
  );
}
