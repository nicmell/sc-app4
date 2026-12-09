import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Spinner,
} from "ui-components";

import type { ReactElement } from "react";

export const title = "Loader";

export default function LoaderDemo(): ReactElement {
  return (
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
  );
}
