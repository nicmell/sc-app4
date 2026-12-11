import { Component, createContext, lazy, Suspense, useContext } from "react";
import { Alert, AlertDescription } from "ui-components";

import { layoutOf, ROOT_ZONE, slotNodes } from "./model.ts";

import type { LoadedWidget, WidgetComponent } from "../plugins/load.ts";
import type { LayoutData, LayoutNode, NodeProps, Zone } from "./model.ts";
import type {
  ComponentType,
  CSSProperties,
  LazyExoticComponent,
  ReactElement,
  ReactNode,
} from "react";
import type { JsonObject } from "sclang-rpc";
import type { ManifestWidget } from "sclang-rpc-cli/plugin";

/** An element of the app: a container whose component renders each of its slots with `Slot`. */
export interface ElementType extends ManifestWidget {
  kind: "element";
  component: WidgetComponent;
}

/** A widget of a plugin, whose module loads when the panel first shows it. */
export interface WidgetType extends LoadedWidget {
  kind: "widget";
}

/** A type of node that the layout can hold. */
export type NodeType = ElementType | WidgetType;

/** The types of nodes by their names: `Grid`, or `<plugin id>/<widget id>`. */
export type Registry = ReadonlyMap<string, NodeType>;

/** The props of the zone of a slot, around the nodes of the slot. */
export interface ZoneProps {
  readonly zone: Zone;
  readonly style: CSSProperties | undefined;
  /** Whether the slot holds no node. */
  readonly empty: boolean;
  readonly children: ReactNode;
}

/** The props of the frame of a node, around what the node renders. */
export interface FrameProps {
  readonly node: LayoutNode;
  readonly children: ReactNode;
}

/** The parts of the view that differ by mode: the zone of a slot, and the frame of a node. */
export interface LayoutParts {
  readonly Zone: ComponentType<ZoneProps>;
  readonly Frame: ComponentType<FrameProps>;
}

function RunZone({ style, children }: ZoneProps): ReactElement {
  return (
    <div className="layout-zone" style={style}>
      {children}
    </div>
  );
}

function RunFrame({ children }: FrameProps): ReactNode {
  return children;
}

/** The parts of the view. Without a provider, those of the run mode. */
export const LayoutPartsContext = createContext<LayoutParts>({
  Zone: RunZone,
  Frame: RunFrame,
});

const RegistryContext = createContext<Registry>(new Map());

/** The element whose component renders now, which its `Slot`s read. */
const ElementContext = createContext<LayoutNode | null>(null);

interface BoundaryProps {
  readonly title: string;
  readonly props: NodeProps;
  readonly children: ReactNode;
}

interface BoundaryState {
  readonly error: Error | null;
  readonly props: NodeProps;
}

/** Shows the error of a node in its place, an error of its load or of its render, until its props change. */
class NodeBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null, props: this.props.props };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(
    next: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    return next.props === state.props
      ? null
      : { error: null, props: next.props };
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

/** A node of a type that the registry does not know, such as a widget of a plugin that left the plugins folder. */
function Placeholder({ type }: { readonly type: string }): ReactElement {
  return (
    <Alert className="plugin-failure">
      <AlertDescription>{type} is not installed</AlertDescription>
    </Alert>
  );
}

/** The lazy component of each widget, by the function that loads its module. */
const components = new WeakMap<
  WidgetType["component"],
  LazyExoticComponent<WidgetComponent>
>();

/** The component of `widget`, which loads when the panel first shows it. */
function componentOf(widget: WidgetType): LazyExoticComponent<WidgetComponent> {
  const known = components.get(widget.component);
  if (known) {
    return known;
  }
  const component = lazy(widget.component);
  components.set(widget.component, component);
  return component;
}

/** The component of the type of `node`, with the props of `node` but `id` and `layout`. */
function NodeContent({
  node,
  type,
}: {
  readonly node: LayoutNode;
  readonly type: NodeType;
}): ReactElement {
  const { id, layout, ...props } = node.props;
  if (type.kind === "element") {
    const Element = type.component;
    return (
      <ElementContext value={node}>
        <Element {...props} />
      </ElementContext>
    );
  }
  const Loaded = componentOf(type);
  return (
    <Suspense fallback={null}>
      <Loaded {...props} />
    </Suspense>
  );
}

function NodeView({
  node,
  style,
}: {
  readonly node: LayoutNode;
  readonly style: CSSProperties | undefined;
}): ReactElement {
  const registry = useContext(RegistryContext);
  const parts = useContext(LayoutPartsContext);
  const type = registry.get(node.type);
  return (
    <div data-widget={node.type} data-node={node.props.id} style={style}>
      <parts.Frame node={node}>
        {type ? (
          <NodeBoundary title={type.title} props={node.props}>
            <NodeContent node={node} type={type} />
          </NodeBoundary>
        ) : (
          <Placeholder type={node.type} />
        )}
      </parts.Frame>
    </div>
  );
}

/** The style of a child of a zone, from the fields of its place, `props.layout`. */
type ItemStyle = (layout: JsonObject) => CSSProperties;

function ZoneView({
  zone,
  nodes,
  style,
  itemStyle,
}: {
  readonly zone: Zone;
  readonly nodes: LayoutNode[];
  readonly style: CSSProperties | undefined;
  readonly itemStyle: ItemStyle | undefined;
}): ReactElement {
  const parts = useContext(LayoutPartsContext);
  return (
    <parts.Zone zone={zone} style={style} empty={nodes.length === 0}>
      {nodes.map((node) => (
        <NodeView
          key={node.props.id}
          node={node}
          style={itemStyle?.(layoutOf(node))}
        />
      ))}
    </parts.Zone>
  );
}

/** The children of the slot `name` of the element that renders it, in the zone of that slot. */
export function Slot({
  name,
  style,
  itemStyle,
}: {
  readonly name: string;
  readonly style?: CSSProperties | undefined;
  readonly itemStyle?: ItemStyle | undefined;
}): ReactElement {
  const element = useContext(ElementContext);
  if (!element) {
    throw new Error(`the slot ${name} renders outside an element`);
  }
  return (
    <ZoneView
      zone={{ parent: element.props.id, slot: name }}
      nodes={slotNodes(element, name)}
      style={style}
      itemStyle={itemStyle}
    />
  );
}

/** The nodes of `data`, in a column, each with the component of its type in `registry`. */
export function LayoutView({
  data,
  registry,
}: {
  readonly data: LayoutData;
  readonly registry: Registry;
}): ReactElement {
  return (
    <RegistryContext value={registry}>
      <ZoneView
        zone={ROOT_ZONE}
        nodes={data.content}
        style={undefined}
        itemStyle={undefined}
      />
    </RegistryContext>
  );
}
