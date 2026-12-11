import { Autocomplete as AutocompletePrimitive } from "@base-ui/react/autocomplete";

import { Input } from "../../components/ui/input.tsx";

import type { ReactElement, ReactNode } from "react";

/** A suggestion of an `Autocomplete`: the text that it puts in the input, and a detail that shows beside it. */
export interface AutocompleteSuggestion {
  readonly value: string;
  readonly detail?: string | undefined;
}

export interface AutocompleteProps {
  /** The text of the input. */
  readonly value: string;
  /** Takes each change of the text: a key press, or the choice of a suggestion. */
  readonly onValueChange: (value: string) => void;
  readonly suggestions: readonly AutocompleteSuggestion[];
  /** Takes each opening and closing of the list of suggestions. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** What the list shows when no suggestion matches the text. */
  readonly empty?: ReactNode;
  readonly id?: string | undefined;
  readonly "aria-label"?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** The classes of the input. */
  readonly className?: string | undefined;
}

/** A text input with a list of suggestions that match its text. Any text is a value, in the list or not. */
export function Autocomplete({
  value,
  onValueChange,
  suggestions,
  onOpenChange,
  empty,
  className,
  ...input
}: AutocompleteProps): ReactElement {
  return (
    <AutocompletePrimitive.Root
      items={suggestions}
      value={value}
      onValueChange={(next) => {
        onValueChange(next);
      }}
      onOpenChange={(open) => {
        onOpenChange?.(open);
      }}
      itemToStringValue={(suggestion) => suggestion.value}
      openOnInputClick
    >
      <AutocompletePrimitive.Input
        data-slot="autocomplete"
        render={<Input className={className} />}
        {...input}
      />
      <AutocompletePrimitive.Portal>
        <AutocompletePrimitive.Positioner
          sideOffset={4}
          className="isolate z-50"
        >
          <AutocompletePrimitive.Popup
            data-slot="autocomplete-popup"
            className="max-h-(--available-height) w-(--anchor-width) min-w-36 overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
          >
            <AutocompletePrimitive.Empty className="px-1.5 py-1 text-sm text-muted-foreground empty:hidden">
              {empty}
            </AutocompletePrimitive.Empty>
            <AutocompletePrimitive.List>
              {(suggestion: AutocompleteSuggestion) => (
                <AutocompletePrimitive.Item
                  key={suggestion.value}
                  value={suggestion}
                  data-slot="autocomplete-item"
                  className="flex w-full min-w-0 cursor-default items-baseline gap-2 rounded-md px-1.5 py-1 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="shrink-0">{suggestion.value}</span>
                  {suggestion.detail === undefined ? null : (
                    <span className="min-w-0 truncate text-xs text-muted-foreground">
                      {suggestion.detail}
                    </span>
                  )}
                </AutocompletePrimitive.Item>
              )}
            </AutocompletePrimitive.List>
          </AutocompletePrimitive.Popup>
        </AutocompletePrimitive.Positioner>
      </AutocompletePrimitive.Portal>
    </AutocompletePrimitive.Root>
  );
}
