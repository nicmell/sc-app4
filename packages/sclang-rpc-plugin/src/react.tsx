import { Component, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SclangRpcProvider } from "sclang-rpc/react";
import type { Parcel } from "./index.ts";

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

/**
 * A parcel that draws `component` in a React root of its own, on the element and with the prefix of ids that
 * the host gives it. The component reaches sclang with `useSclang`, through the SclangService of the host.
 */
export function createParcel(component: ComponentType): Parcel {
  const Inner = component;
  const roots = new WeakMap<HTMLElement, Root>();
  return {
    async mount({ domElement, identifierPrefix, host }) {
      const root = createRoot(domElement, { identifierPrefix });
      roots.set(domElement, root);
      root.render(
        <ParcelBoundary>
          <SclangRpcProvider service={host.sclang}>
            <Inner />
          </SclangRpcProvider>
        </ParcelBoundary>,
      );
    },
    async unmount({ domElement }) {
      const root = roots.get(domElement);
      roots.delete(domElement);
      // The app unmounts the parcel during its own commit, when React refuses a synchronous unmount.
      setTimeout(() => root?.unmount());
    },
  };
}
