import { Component, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Parcel, ParcelProps } from "./index.ts";

/** Shows the error of a parcel in its place: an error boundary of the app does not see another React root. */
class ParcelBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    return this.state.error ? <div role="alert">{this.state.error.message}</div> : this.props.children;
  }
}

/** A parcel that draws `component` in a React root of its own, with the copy of React of the plugin. */
export function reactParcel<P>(component: ComponentType<ParcelProps<P>>): Parcel<P> {
  const Inner = component;
  const roots = new WeakMap<HTMLElement, Root>();
  const render = (props: ParcelProps<P>) =>
    roots.get(props.domElement)?.render(
      <ParcelBoundary>
        <Inner {...props} />
      </ParcelBoundary>,
    );
  return {
    async mount(props) {
      // The prefix keeps the ids of useId apart from those of the app.
      roots.set(props.domElement, createRoot(props.domElement, { identifierPrefix: "plg-" }));
      render(props);
    },
    async update(props) {
      render(props);
    },
    async unmount(props) {
      const root = roots.get(props.domElement);
      roots.delete(props.domElement);
      // The app unmounts the parcel during its own commit, when React refuses a synchronous unmount.
      setTimeout(() => root?.unmount());
    },
  };
}
