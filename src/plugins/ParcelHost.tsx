import { useEffect, useRef, useState } from "react";
import type { Contribution, HostApi, Parcel, ParcelProps, SlotId } from "sclang-rpc-plugin";
import type { ActivePlugin } from "./load";

const NO_PROPS: Record<string, unknown> = {};

/** The React roots of the parcels so far, which number the prefixes of their ids. */
let roots = 0;

/** Mounts the parcel of `contribution` in an element of its own, with a prefix of ids of its own. */
export function ParcelHost({
  contribution,
  host,
  props = NO_PROPS,
}: {
  contribution: Contribution;
  host: HostApi;
  props?: Record<string, unknown>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mounted = useRef<{ parcel: Parcel; props: ParcelProps } | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    // A new element for each mount: under StrictMode the second mount comes before the deferred unmount of the
    // first, and a second createRoot on the same element makes React report an error.
    const domElement = ref.current!.appendChild(document.createElement("div"));
    const parcelProps: ParcelProps = { domElement, identifierPrefix: `${contribution.id}-${++roots}-`, host, props };
    let cancelled = false;
    (async () => {
      try {
        const parcel = await contribution.load();
        if (cancelled) return;
        await parcel.bootstrap?.();
        await parcel.mount(parcelProps);
        if (cancelled) return void parcel.unmount(parcelProps);
        mounted.current = { parcel, props: parcelProps };
      } catch (caught) {
        setError(caught instanceof Error ? caught : new Error(String(caught)));
      }
    })();
    return () => {
      cancelled = true;
      const current = mounted.current;
      mounted.current = null;
      current?.parcel.unmount(current.props).catch(console.error);
      domElement.remove();
    };
  }, [contribution, host]);

  useEffect(() => {
    const current = mounted.current;
    if (!current || current.props.props === props) return;
    current.props = { ...current.props, props };
    void current.parcel.update?.(current.props);
  }, [props]);

  if (error) {
    return (
      <div role="alert">
        {contribution.title} is not available: {error.message}
      </div>
    );
  }
  return <div ref={ref} data-plugin={contribution.id} />;
}

/** The parcels of every contribution of `plugins` to `slot`. */
export function PluginSlot({ slot, plugins }: { slot: SlotId; plugins: ActivePlugin[] }) {
  return (
    <>
      {plugins.flatMap((plugin) =>
        plugin.definition.contributions
          .filter((contribution) => contribution.slot === slot)
          .map((contribution) => (
            <ParcelHost key={`${plugin.entry.id}/${contribution.id}`} contribution={contribution} host={plugin.host} />
          )),
      )}
    </>
  );
}
