import { useMemo, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { useSclang } from "sclang-rpc/react";
import { Autocomplete, FieldError } from "ui-components";

import { listVariables } from "../variables.ts";

import type { Variable } from "../variables.ts";
import type { ReactElement } from "react";
import type { Json } from "sclang-rpc";

/**
 * The control of a `variable` field: the name of a ~variable, with the variables of `currentEnvironment` as
 * suggestions, which load at each opening of the list. Any name is a value, declared in sclang or not.
 */
export function VariableField({
  id,
  value,
  onChange,
}: {
  readonly id: string;
  readonly value: Json | undefined;
  readonly onChange: (value: string) => void;
}): ReactElement {
  const sclang = useSclang();
  const [variables, setVariables] = useState<readonly Variable[]>([]);
  const [failure, setFailure] = useState<string>();
  const suggestions = useMemo(
    () =>
      variables.map((variable) => ({
        value: variable.name,
        detail: `${variable.className} ${variable.value}`,
      })),
    [variables],
  );
  const load = async () => {
    try {
      setVariables(await listVariables(sclang));
      setFailure(undefined);
    } catch (error) {
      setFailure(`cannot list the variables: ${errorMessage(error)}`);
    }
  };
  return (
    <>
      <Autocomplete
        id={id}
        value={typeof value === "string" ? value : ""}
        onValueChange={onChange}
        suggestions={suggestions}
        empty="No variable matches"
        onOpenChange={(open) => {
          if (open) {
            // load shows its own failure under the field.
            void load();
          }
        }}
      />
      {failure === undefined ? null : <FieldError>{failure}</FieldError>}
    </>
  );
}
