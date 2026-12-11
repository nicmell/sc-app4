import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
} from "ui-components";

import type { ReactElement } from "react";

export const title = "Field";

/** A group of fields with their labels, one with an error, and a set with a legend. */
export default function FieldDemo(): ReactElement {
  return (
    <>
      <FieldGroup className="wide">
        <Field>
          <FieldLabel htmlFor="field-demo-title">Title</FieldLabel>
          <Input id="field-demo-title" defaultValue="Filter" />
        </Field>
        <Field data-invalid="true">
          <FieldLabel htmlFor="field-demo-variable">Variable</FieldLabel>
          <Input id="field-demo-variable" defaultValue="cutoff" aria-invalid />
          <FieldError>
            cannot list the variables: sclang is not connected
          </FieldError>
        </Field>
      </FieldGroup>
      <FieldSet className="wide">
        <FieldLegend variant="label">Layout</FieldLegend>
        <Field>
          <FieldLabel htmlFor="field-demo-columns">Grid columns</FieldLabel>
          <Input
            id="field-demo-columns"
            type="number"
            min={1}
            max={12}
            defaultValue={2}
          />
        </Field>
      </FieldSet>
    </>
  );
}
