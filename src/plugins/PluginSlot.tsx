import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import type { Contribution, SlotId } from "sclang-rpc-bridge/plugin";
import type { LoadedPlugin } from "./load";

/** Shows the error of a contribution in its place: an error of its load, or of its render. */
class ContributionBoundary extends Component<{ title: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="plugin-failure">
        {this.props.title} is not available: {error.message}
      </div>
    );
  }
}

/** The component of `contribution`, which downloads when the slot first shows it. */
function ContributionView({ contribution }: { contribution: Contribution }) {
  const [Loaded] = useState(() => lazy(() => contribution.load()));
  return (
    <ContributionBoundary title={contribution.title}>
      <div data-plugin={contribution.id}>
        <Suspense fallback={null}>
          <Loaded />
        </Suspense>
      </div>
    </ContributionBoundary>
  );
}

/** The components of every contribution of `plugins` to `slot`. */
export function PluginSlot({ slot, plugins }: { slot: SlotId; plugins: LoadedPlugin[] }) {
  return (
    <>
      {plugins.flatMap((plugin) =>
        plugin.definition.contributions
          .filter((contribution) => contribution.slot === slot)
          .map((contribution) => <ContributionView key={`${plugin.entry.id}/${contribution.id}`} contribution={contribution} />),
      )}
    </>
  );
}
