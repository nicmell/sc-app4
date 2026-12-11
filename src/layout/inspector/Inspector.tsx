import { useId } from "react";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "ui-components";

import { find, layoutOf, setProps } from "../model.ts";

import { NumberField } from "./fields/NumberField.tsx";
import { RadioField } from "./fields/RadioField.tsx";
import { SelectField } from "./fields/SelectField.tsx";
import { TextField } from "./fields/TextField.tsx";
import { VariableField } from "./fields/VariableField.tsx";

import type { Registry } from "../LayoutView.tsx";
import type { LayoutData } from "../model.ts";
import type { ReactElement } from "react";
import type { Json, JsonObject } from "sclang-rpc";
import type { WidgetField } from "sclang-rpc-cli/plugin";

/** The fields of the place of a node in its parent, in `props.layout`, by the type of the parent. */
const LAYOUT_FIELDS: Readonly<
  Partial<Record<string, Readonly<Record<string, WidgetField>>>>
> = {
  Grid: {
    spanCol: {
      type: "number",
      label: "Grid columns",
      min: 1,
      max: 12,
      step: 1,
    },
    spanRow: { type: "number", label: "Grid rows", min: 1, max: 12, step: 1 },
  },
  Flex: {
    grow: {
      type: "radio",
      label: "Flex grow",
      options: [
        { label: "No", value: false },
        { label: "Yes", value: true },
      ],
    },
  },
};

interface ControlProps {
  /** The id of the element that the label of the field names. */
  readonly id: string;
  readonly labelId: string;
  readonly field: WidgetField;
  readonly value: Json | undefined;
  readonly onChange: (value: Json) => void;
}

/** The control of `field`, by its type. */
function Control({
  id,
  labelId,
  field,
  value,
  onChange,
}: ControlProps): ReactElement {
  switch (field.type) {
    case "text": {
      return <TextField id={id} value={value} onChange={onChange} />;
    }
    case "number": {
      return (
        <NumberField id={id} field={field} value={value} onChange={onChange} />
      );
    }
    case "select": {
      return (
        <SelectField
          id={id}
          options={field.options}
          value={value}
          onChange={onChange}
        />
      );
    }
    case "radio": {
      return (
        <RadioField
          labelId={labelId}
          options={field.options}
          value={value}
          onChange={onChange}
        />
      );
    }
    case "variable": {
      return <VariableField id={id} value={value} onChange={onChange} />;
    }
  }
}

/** A field of the form: its label, `field.label` or `name`, and its control. */
function FieldRow({
  name,
  field,
  value,
  onChange,
}: {
  readonly name: string;
  readonly field: WidgetField;
  readonly value: Json | undefined;
  readonly onChange: (value: Json) => void;
}): ReactElement {
  const id = useId();
  const labelId = `${id}-label`;
  return (
    <Field>
      <FieldLabel id={labelId} htmlFor={id}>
        {field.label ?? name}
      </FieldLabel>
      <Control
        id={id}
        labelId={labelId}
        field={field}
        value={value}
        onChange={onChange}
      />
    </Field>
  );
}

/**
 * The Configure tab: the title, the type and the Delete button of the selected node, the form of the fields of its
 * type, and the Layout group of its place in its parent. Each change goes to `onChange` at once.
 */
export function Inspector({
  data,
  registry,
  selected,
  onChange,
  onRemove,
}: {
  readonly data: LayoutData;
  readonly registry: Registry;
  readonly selected: string | null;
  /** Takes the layout after each change of a field. */
  readonly onChange: (data: LayoutData) => void;
  readonly onRemove: (id: string) => void;
}): ReactElement {
  const found = selected === null ? undefined : find(data, selected);
  if (!found) {
    return (
      <p className="layout-hint">
        Select an element of the layout to configure it.
      </p>
    );
  }
  const { node, zone } = found;
  const { id } = node.props;
  const type = registry.get(node.type);
  const fields = Object.entries(type?.fields ?? {});
  const parent = zone.parent === null ? undefined : find(data, zone.parent);
  const place = parent && LAYOUT_FIELDS[parent.node.type];
  const layout = layoutOf(node);
  const set = (props: JsonObject) => {
    onChange(setProps(data, id, props));
  };
  return (
    <div className="layout-configure">
      <div className="layout-configure-head">
        <p className="layout-configure-title">{type?.title ?? node.type}</p>
        <p className="layout-configure-type">{node.type}</p>
        <Button
          variant="destructive"
          size="sm"
          onClick={() => {
            onRemove(id);
          }}
        >
          Delete
        </Button>
      </div>
      {fields.length === 0 ? null : (
        <FieldGroup className="layout-fields">
          {fields.map(([name, field]) => (
            <FieldRow
              key={`${id}:${name}`}
              name={name}
              field={field}
              value={node.props[name]}
              onChange={(value) => {
                set({ [name]: value });
              }}
            />
          ))}
        </FieldGroup>
      )}
      {place === undefined ? null : (
        <FieldSet className="layout-fields">
          <FieldLegend variant="label">Layout</FieldLegend>
          {Object.entries(place).map(([name, field]) => (
            <FieldRow
              key={`${id}:layout:${name}`}
              name={name}
              field={field}
              value={layout[name]}
              onChange={(value) => {
                set({ layout: { ...layout, [name]: value } });
              }}
            />
          ))}
        </FieldSet>
      )}
    </div>
  );
}
