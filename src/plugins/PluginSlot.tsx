import { Component, lazy, Suspense } from "react";
import { Alert, AlertDescription } from "ui-components";

import type { LoadedPlugin, LoadedWidget, WidgetComponent } from "./load.ts";
import type { LazyExoticComponent, ReactElement, ReactNode } from "react";

/** Shows the error of a widget in its place: an error of its load, or of its render. */
class WidgetBoundary extends Component<
  { title: string; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }
    return (
      <Alert variant="destructive" className="plugin-failure">
        <AlertDescription>
          {this.props.title} is not available: {error.message}
        </AlertDescription>
      </Alert>
    );
  }
}

/** The lazy component of each widget. */
const components = new WeakMap<
  LoadedWidget,
  LazyExoticComponent<WidgetComponent>
>();

/** The component of `widget`, which loads when the panel first shows it. */
function componentOf(
  widget: LoadedWidget,
): LazyExoticComponent<WidgetComponent> {
  const known = components.get(widget);
  if (known) {
    return known;
  }
  const component = lazy(widget.component);
  components.set(widget, component);
  return component;
}

function WidgetView({
  id,
  widget,
}: {
  readonly id: string;
  readonly widget: LoadedWidget;
}): ReactElement {
  const Loaded = componentOf(widget);
  return (
    <WidgetBoundary title={widget.title}>
      <div data-plugin={id}>
        <Suspense fallback={null}>
          <Loaded {...widget.defaultProps} />
        </Suspense>
      </div>
    </WidgetBoundary>
  );
}

/** The components of every widget of `plugins`, with their default props. */
export function PluginSlot({
  plugins,
}: {
  readonly plugins: LoadedPlugin[];
}): ReactElement {
  return (
    <>
      {plugins.flatMap((plugin) =>
        Object.entries(plugin.widgets).map(([id, widget]) => (
          <WidgetView
            key={`${plugin.entry.id}/${id}`}
            id={id}
            widget={widget}
          />
        )),
      )}
    </>
  );
}
