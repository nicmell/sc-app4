/** An event of the channel of the command start_sclang of the Tauri app. */
export type SclangEvent =
  | { event: "output"; stream: "stdout" | "stderr"; bytes: number[] }
  | { event: "exit"; code: number | null };

/** The answer of start_sclang. */
export interface Started {
  pid: number;
  includePaths: string[];
  /** The manifests whose include paths sclang did not get, each as a sentence. */
  problems: string[];
}

/** The sclang of the Tauri app, as the loader shows it. Outside Tauri, the page starts no sclang. */
export type SclangState =
  | { state: "outside" }
  | { state: "starting" }
  | { state: "running" }
  | { state: "failed"; message: string }
  | { state: "exited"; code: number | null };

/** The line of the output at the exit of sclang. */
export function exitLine(code: number | null): string {
  return code === null
    ? "sclang exited after a signal"
    : `sclang exited with code ${code}`;
}

/**
 * A handler of the events of start_sclang: it gives the text of the output of sclang to `append`, and its exit to
 * `onExit`. Each stream has a decoder of its own, because a chunk can end inside a UTF-8 character.
 */
export function outputEvents(
  append: (text: string) => void,
  onExit: (code: number | null) => void,
): (event: SclangEvent) => void {
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  return (event) => {
    if (event.event === "output") {
      append(
        decoders[event.stream].decode(new Uint8Array(event.bytes), {
          stream: true,
        }),
      );
      return;
    }
    append(
      `${decoders.stdout.decode()}${decoders.stderr.decode()}${exitLine(event.code)}\n`,
    );
    onExit(event.code);
  };
}

/** The text of the loader while sclang has not answered yet, or undefined when the page shows no loader. */
export function loaderText(sclang: SclangState): string | undefined {
  switch (sclang.state) {
    case "outside":
      return undefined;
    case "starting":
    case "running":
      return "Starting sclang…";
    case "failed":
      return `Cannot start sclang: ${sclang.message}`;
    case "exited":
      return exitLine(sclang.code);
  }
}
