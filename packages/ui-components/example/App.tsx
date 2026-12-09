import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "ui-components";

import type { ReactElement, ReactNode } from "react";

/** The color schemes of the page: the system's, or one that the class of `<html>` forces. */
const SCHEMES = ["system", "light", "dark"] as const;

type Scheme = (typeof SCHEMES)[number];

function isScheme(value: string | undefined): value is Scheme {
  return SCHEMES.some((scheme) => scheme === value);
}

/** A module of `demos`: the title of its section, and the component of its row. */
interface Demo {
  readonly title: string;
  readonly default: () => ReactElement;
}

function isDemo(value: unknown): value is Demo {
  return (
    typeof value === "object" &&
    value !== null &&
    "title" in value &&
    typeof value.title === "string" &&
    "default" in value &&
    typeof value.default === "function"
  );
}

const demoModules = import.meta.webpackContext("./demos", {
  regExp: /\.tsx$/u,
});
const demoKeys = demoModules.keys();
demoKeys.sort();

/** The demos, in the order of their file names. */
const DEMOS = demoKeys.map((key) => {
  const demo = demoModules(key);
  if (!isDemo(demo)) {
    throw new TypeError(`${key} exports no title or no component`);
  }
  return demo;
});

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

/** The demo: a section for each module of `demos`, in the color scheme that the header sets. */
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

      {DEMOS.map((demo) => {
        const Row = demo.default;
        return (
          <Section key={demo.title} title={demo.title}>
            <Row />
          </Section>
        );
      })}
    </div>
  );
}
