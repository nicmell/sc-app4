import { useState } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Fader,
  Knob,
  LogView,
  ParameterField,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  RockerSwitch,
  Spinner,
  StatusBar,
  ToggleGroup,
  ToggleGroupItem,
  ZoomFrame,
} from "ui-components";

import type { ReactElement, ReactNode } from "react";

/** The color schemes of the page: the system's, or one that the class of `<html>` forces. */
const SCHEMES = ["system", "light", "dark"] as const;

type Scheme = (typeof SCHEMES)[number];

function isScheme(value: string | undefined): value is Scheme {
  return SCHEMES.some((scheme) => scheme === value);
}

/** A pan as it reads: C in the middle, else the side and the percent. */
function panText(value: number): string {
  const percent = Math.round(Math.abs(value) * 100);
  if (percent === 0) {
    return "C";
  }
  return `${value < 0 ? "L" : "R"} ${percent}`;
}

/** A frequency as it reads, in Hz or kHz. */
function hzText(value: number): string {
  return value < 1000
    ? `${Math.round(value)} Hz`
    : `${(value / 1000).toFixed(1)} kHz`;
}

/** The points of a sine wave of 128 frames, over `frames` frames at `levels` times its height, in a box of 400 by 200. */
function sinePoints(frames: number, levels: number): string {
  const points: string[] = [];
  for (let column = 0; column <= 400; column++) {
    const frame = (column / 400) * frames;
    const sample = Math.sin((2 * Math.PI * frame) / 128);
    points.push(`${String(column)},${String(100 - sample * levels * 90)}`);
  }
  return points.join(" ");
}

/** A wave in a ZoomFrame, whose axes zoom like those of a scope: time from 4096 frames to 64, and the levels. */
function ZoomDemo(): ReactElement {
  const [time, setTime] = useState(1);
  const [levels, setLevels] = useState(1);
  return (
    <ZoomFrame
      className="zoom"
      x={{
        label: "Time",
        zoom: time,
        min: 0.25,
        max: 16,
        defaultZoom: 1,
        onZoomChange: setTime,
      }}
      y={{
        label: "Levels",
        zoom: levels,
        min: 0.125,
        max: 16,
        defaultZoom: 1,
        onZoomChange: setLevels,
      }}
    >
      <svg
        className="wave"
        viewBox="0 0 400 200"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline points={sinePoints(1024 / time, levels)} />
      </svg>
    </ZoomFrame>
  );
}

/** A log that grows by a line at each press of Add, and empties with its Clear button. */
function LogDemo(): ReactElement {
  const [lines, setLines] = useState(["-> a Synth", "-> 3"]);
  return (
    <div className="stack">
      <Button
        className="add"
        variant="outline"
        size="xs"
        onClick={() => {
          setLines((current) => [
            ...current,
            `-> ${String(current.length + 1)}`,
          ]);
        }}
      >
        Add
      </Button>
      <LogView
        className="log"
        text={lines.join("\n")}
        onClear={() => {
          setLines([]);
        }}
      />
    </div>
  );
}

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section className="section" aria-label={title}>
      <h2>{title}</h2>
      <div className="row">{children}</div>
    </section>
  );
}

/** The demo: each component in its sizes and states, in the color scheme that the header sets. */
export default function App(): ReactElement {
  const [scheme, setScheme] = useState<Scheme>("system");
  const choose = (next: Scheme) => {
    setScheme(next);
    document.documentElement.className = next === "system" ? "" : next;
  };
  return (
    <div className="page">
      <header className="header">
        <h1>ui-components</h1>
        <ToggleGroup
          aria-label="Color scheme"
          variant="outline"
          size="sm"
          value={[scheme]}
          onValueChange={(values) => {
            const [next] = values;
            if (isScheme(next)) {
              choose(next);
            }
          }}
        >
          {SCHEMES.map((name) => (
            <ToggleGroupItem key={name} value={name} className="scheme">
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </header>

      <Section title="Knob">
        <Knob label="xs" size="xs" defaultValue={30} />
        <Knob label="sm" size="sm" defaultValue={45} />
        <Knob label="Level" defaultValue={60} valueLabel="always" />
        <Knob label="lg" size="lg" defaultValue={75} />
        <Knob label="xl" size="xl" defaultValue={90} />
        <Knob
          label="Pan"
          min={-1}
          max={1}
          step={0.01}
          largeStep={0.1}
          anchor={0}
          defaultValue={0}
          formatValue={panText}
          valueLabel="always"
        />
        <Knob
          label="Cutoff"
          min={20}
          max={20_000}
          step={1}
          scale="log"
          defaultValue={1000}
          formatValue={hzText}
          valueLabel="always"
          marks={[20, 200, 2000, 20_000]}
        />
        <Knob label="Disabled" defaultValue={40} disabled />
      </Section>

      <Section title="Fader">
        <Fader label="Volume" defaultValue={-6} valueLabel="always" />
        <Fader
          label="Marks"
          defaultValue={0}
          marks={[6, 0, -6, -12, -24, -48, -60]}
        />
        <Fader label="sm" size="sm" defaultValue={-12} />
        <Fader label="lg" size="lg" defaultValue={-3} />
        <Fader label="Disabled" defaultValue={-20} disabled />
        <Fader
          label="Horizontal"
          className="wide"
          orientation="horizontal"
          min={0}
          max={100}
          defaultValue={40}
          valueLabel="always"
        />
      </Section>

      <Section title="Rocker switch">
        <RockerSwitch label="Power" defaultChecked />
        <RockerSwitch label="Gate" />
        <RockerSwitch
          label="Phase"
          orientation="horizontal"
          size="sm"
          onLabel="Ø"
          offLabel="Ø"
        />
        <RockerSwitch label="Disabled" disabled />
      </Section>

      <Section title="Toggle group">
        <ToggleGroup
          aria-label="Rate"
          variant="outline"
          size="sm"
          defaultValue={["audio"]}
        >
          <ToggleGroupItem value="audio">Audio</ToggleGroupItem>
          <ToggleGroupItem value="control">Control</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          aria-label="Style"
          variant="outline"
          size="sm"
          defaultValue={["tracks"]}
        >
          <ToggleGroupItem value="tracks">Tracks</ToggleGroupItem>
          <ToggleGroupItem value="overlay">Overlay</ToggleGroupItem>
          <ToggleGroupItem value="xy">X/Y</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          aria-label="Disabled"
          variant="outline"
          size="sm"
          defaultValue={["on"]}
          disabled
        >
          <ToggleGroupItem value="on">On</ToggleGroupItem>
          <ToggleGroupItem value="off">Off</ToggleGroupItem>
        </ToggleGroup>
      </Section>

      <Section title="Parameter field">
        <ParameterField label="Index" min={0} defaultValue={4} size="sm" />
        <ParameterField
          label="Channels"
          min={1}
          max={128}
          defaultValue={2}
          size="sm"
        />
        <ParameterField
          label="Freq"
          unit="Hz"
          min={20}
          max={20_000}
          defaultValue={440}
        />
        <ParameterField label="Disabled" defaultValue={1} disabled />
      </Section>

      <Section title="Zoom frame">
        <ZoomDemo />
      </Section>

      <Section title="Status bar">
        <div className="stack">
          <StatusBar light="on">sclang 3.14.1 · UDP 57120</StatusBar>
          <StatusBar light="waiting">sclang: connecting…</StatusBar>
          <StatusBar light="error">sclang is not connected</StatusBar>
        </div>
      </Section>

      <Section title="Log view">
        <LogDemo />
      </Section>

      <Section title="Alert">
        <div className="stack">
          <Alert>
            <AlertTitle>X/Y</AlertTitle>
            <AlertDescription>
              x/y scoping with one channel only; y will be a constant 0
            </AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <AlertTitle>The plugin example failed</AlertTitle>
            <AlertDescription>cannot load its library</AlertDescription>
          </Alert>
        </div>
      </Section>

      <Section title="Loader">
        <Empty className="loader">
          <EmptyHeader>
            <EmptyMedia>
              <Spinner />
            </EmptyMedia>
            <EmptyTitle>Starting sclang…</EmptyTitle>
            <EmptyDescription>
              The editor opens once sclang answers.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </Section>

      <Section title="Resizable">
        <div className="split">
          <ResizablePanelGroup orientation="horizontal">
            <ResizablePanel defaultSize="50%">
              <ResizablePanelGroup orientation="vertical">
                <ResizablePanel defaultSize="68%">
                  <div className="pane">Editor</div>
                </ResizablePanel>
                <ResizableHandle />
                <ResizablePanel defaultSize="32%">
                  <div className="pane">Output</div>
                </ResizablePanel>
              </ResizablePanelGroup>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize="50%">
              <div className="pane">Plugins</div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      </Section>
    </div>
  );
}
