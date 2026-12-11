import type { SclangService } from "sclang-rpc";

/** A ~variable of `currentEnvironment`: its name without the tilde, the class of its value, and the value as sclang prints it. */
export interface Variable {
  readonly name: string;
  readonly className: string;
  readonly value: string;
}

/**
 * The variables of `currentEnvironment` in `sclang`, from `roots` and `inspect`: the first page of `inspect`, in the
 * order of their names. It must release no handle: docs/app.md, The inspector.
 */
export async function listVariables(
  sclang: SclangService,
): Promise<Variable[]> {
  const roots = await sclang.request("roots");
  const handle = roots.find((root) => root.name === "currentEnvironment")?.ref
    .handle;
  if (handle === undefined) {
    throw new Error("sclang gives no currentEnvironment");
  }
  const environment = await sclang.request("inspect", { target: { handle } });
  return environment.children.map(({ key, ref }) => ({
    name: String(key),
    className: ref.class,
    value: ref.string,
  }));
}
