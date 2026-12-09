import { useState } from "react";
import { Fader, Knob, RockerSwitch } from "ui-components";

import type { ReactElement, ReactNode } from "react";

/** The color schemes of the page: the system's, or one that the class of `<html>` forces. */
const SCHEMES = ["system", "light", "dark"] as const;

type Scheme = (typeof SCHEMES)[number];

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
        <fieldset className="schemes">
          <legend className="hidden-legend">Color scheme</legend>
          {SCHEMES.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={scheme === name}
              onClick={() => {
                choose(name);
              }}
            >
              {name}
            </button>
          ))}
        </fieldset>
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
    </div>
  );
}
