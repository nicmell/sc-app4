# The app

The Tauri process reads its configuration, starts the Rust bridge and opens the window. The page of the window asks the app to start sclang, with the include paths of the plugins. Then it connects to sclang through the bridge, and loads the plugins of the plugins folder. The panel shows its layout, with the components of the plugins.

## Start

```mermaid
sequenceDiagram
  participant App as Tauri process
  participant Bridge as Rust bridge
  participant Page as Page of the window
  participant Sclang as sclang
  participant Plugin as A plugin
  App->>App: read config.json, write the missing keys
  App->>Bridge: listen on 127.0.0.1:57131, for the WebSocket and GET /plugins/
  Bridge->>Bridge: list the plugins folder, and keep the list in memory
  App->>Page: open the window, with __SCLANG_RPC__ and __SC_APP_PLUGINS_URL__
  Page->>Page: show the loader and the output panel
  Page->>App: start_sclang, with a channel
  App->>App: stop the sclang that runs, read the includePaths of each mf-manifest.json, check the UDP port
  App->>Sclang: start sclangPath -i rpc -u 57120 --include-path ..., with SCLANG_RPC_PORT
  Sclang-->>Page: stdout and stderr, through the channel, to the output panel
  Page->>Bridge: open the WebSocket
  Page->>Sclang: hello, through the bridge, until sclang answers
  Sclang-->>Page: Info: the status becomes ready, and the loader goes
  Page->>App: load_store of snippet.scd, the text of the editor
  Page->>Bridge: GET /plugins/, the list of the plugins
  Page->>Bridge: for each plugin, GET its mf-manifest.json under /plugins/, then the remote entry and the files of each expose, through the runtime of Module Federation
  Page->>App: load_store of layout.json, the layout of the panel
  Page->>Plugin: render each widget of the layout in the panel, with the props of its node
```

- The page calls `start_sclang` once per load. At a reload of the window, the command stops sclang, which quits its servers, and starts a new one. The classes of the plugins compile again, and nothing of the old page stays.
- sclang runs in a process group of its own, with what it starts, such as scsynth. When sclang exits, the app gives the rest of the group 2 s to end, then kills it. A scsynth that was still booting gets no /quit from `Server.quitAll`, and a killed sclang quits nothing. Such a scsynth holds the UDP port of sclang, because it inherits its socket, and no new sclang can start on that port.
- The page imports its connection, its language client and its plugins after the answer of `start_sclang`. So it never greets the sclang that the command stops.
- Until sclang answers, a loader covers the editor and the plugin panel, and the output panel shows the output of sclang. If the command fails, or sclang exits before it answers, the loader says so. A class library that does not compile makes sclang exit, and the output panel shows the errors.
- The command answers the pid of sclang, its include paths, and the problems of the manifests whose include paths it refused. The page shows the problems with the plugins that did not load. The command reads the manifests at each start, so the classes of a rebuilt plugin count after a reload. It reads only the plugins that the app listed at its start. It skips a manifest of another version, of another plugin, or without widgets, which the page refuses too. A manifest with a widget that is not valid still gives its include paths, though the page refuses it.
- If the UDP port is busy, the command fails, and starts no sclang. Without the check, sclang takes the next free port, and the bridge then talks to the other sclang. The page then keeps the loader, and writes the error to the output panel. It does not connect, because what answers on that port is not the sclang of the app.
- Each chunk of stdout and stderr goes to the channel, and to the output of the app: the terminal of `tauri dev`. The app reads the pipes after a reload too, because sclang blocks once a pipe is full. The exit of sclang goes to the channel after its last chunk.
- At exit, the app closes the stdin of sclang. sclang runs `Main:shutdown`, which quits scsynth with `Server.quitAll`, and exits. After 5 s, the app kills it, then the rest of its group.
- When the app dies, the pipe closes, and sclang exits the same way. sclang ignores SIGPIPE: otherwise its first write to the pipes of a dead app kills it before it quits scsynth.
- Outside Tauri, in the dev server of the app or in the driver of run-sc-app, the page starts no sclang and shows no loader. It connects to the sclang that runs.

## Configuration

The app reads `config.json` in one of two places:

- In a debug build with `SC_APP_DIR`, in `SC_APP_DIR/config`. The script `yarn tauri` sets `SC_APP_DIR` to `appdir`, which git ignores.
- Otherwise, in the configuration directory of the app: `~/Library/Application Support/com.nick.sc-app/config.json` on macOS.

The app writes the missing keys back with their defaults, and keeps the other keys.

| Key          | Default                                                 | Meaning                                                    |
| ------------ | ------------------------------------------------------- | ---------------------------------------------------------- |
| `sclang`     | `127.0.0.1:57120`                                       | The UDP address of sclang. Its port is the `-u` of sclang. |
| `wsPort`     | `57131`                                                 | The port of the WebSocket of the bridge, on 127.0.0.1.     |
| `sclangPath` | `/Applications/SuperCollider.app/Contents/MacOS/sclang` | The sclang that the app starts.                            |

An older `config.json` can hold the key `plugins`, the catalog of the app before the plugins folder. The app keeps it, and ignores it.

### The files of the page

The folder of `config.json` also holds two files of the page, which only the app writes:

| File          | What it holds                                              |
| ------------- | ---------------------------------------------------------- |
| `layout.json` | The layout of the panel, as [The layout](#the-layout) says |
| `snippet.scd` | The text of the editor                                     |

- `src-tauri/src/store.rs` reads and writes them, and `lib.rs` gives the page three commands over it. `load_store` answers the text of a file, or null for a missing file. `save_store` writes a file. `set_store_aside` renames `layout.json` to `layout.invalid.json`, over an older one.
- The commands take the name of a file, `layout` or `snippet`. They refuse any other name, so a page cannot reach another file of the folder.
- `save_store` writes a temporary file with a name of its own, then renames it over the file. So a crash leaves the old file or the new one, never half of one.
- An error names the path of the file first, as an error of `config.json` does.
- `src/layout/store.ts` holds the commands for the page. Outside Tauri, a load gives null and a save does nothing.
- The page reads each file once per page, with `openStore`. The layout and the text of the editor share it:
  - A missing file gives null, and the page starts from its default.
  - A file that does not read, such as a file whose bytes are not UTF-8 or a file without read permission, goes aside. So does a layout that does not parse. The copy is `layout.invalid.json` or `snippet.invalid.scd`, over an older one. The page shows the error: the panel in an `Alert`, the editor in the output panel. Then it starts from its default, and saves as usual.
  - If such a file cannot go aside either, the page shows that error too, and does not save that file until the window loads again. The file can still hold the work of the user, and a save writes over it.
- The page writes each file through a saver, `createSaver`. It writes 300 ms after a change, one write at a time, and keeps only the latest text that waits. When the page gets hidden, it writes the text that waits at once. When the user leaves the edit mode, the saver of the layout also writes at once. A quit of the app can still lose the last 300 ms, because the page gets no event that it can answer in time.
- The editor starts with the text of `snippet.scd`. Without that text, the editor starts with its first text, `INITIAL_CODE` of `src/editor/document.ts`. Each change of the text goes to the saver.
- The last region of the first text plays a sine for the widgets of `controls`. Inside `s.waitForBoot`, it adds the SynthDef `\sine` with the controls `freq`, `amp`, `pan` and `gate`, as `Pan2.ar(SinOsc.ar(freq), pan, amp)` through `EnvGen.kr(Env.asr(0.01, 1, 0.1), gate)`. After `s.sync`, it puts three control busses in `~freq`, `~pan` and `~gate`, at 440, 0 and 1. Then it puts in `~sine` a synth whose `freq`, `pan` and `gate` read those busses. `Pan2` lowers each channel by 3 dB at the center, so the sine has 0.07 in each channel. Nothing runs this code until the user evaluates the region.

## The plugins folder

Each folder of the plugins folder holds the library of one plugin. [Plugins](plugins.md) describes the library and how to install one. The server of the Rust bridge serves the folder to the page:

- In a debug build with `SC_APP_DIR`, it is `SC_APP_DIR/plugins`, next to the folder of `config.json`. The script `yarn tauri` sets `SC_APP_DIR` to `appdir`. `yarn dev:tauri` links `appdir/plugins/<id>` to the `dist/lib` of each plugin of `plugins/`, and builds each library. It removes the link of a plugin that left `plugins/`.
- Otherwise, it is `plugins` in the configuration directory of the app: `~/Library/Application Support/com.nick.sc-app/plugins` on macOS. A new release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` in that folder, installs one.
- At its start, the bridge lists the folders that hold a `mf-manifest.json`, in the order of their names, and keeps the list in memory. `GET /plugins/` answers it as JSON: the id of each plugin, and the URL of its folder. A new plugin needs a new start of the app.
- The page gets the URL of the list as `window.__SC_APP_PLUGINS_URL__`. `src-tauri/src/plugins.rs` holds the list and the checks of the paths.
- `GET /plugins/<path>` answers a file of the folder, with its content type, `Access-Control-Allow-Origin: *` and `Cache-Control: no-cache`. The page has another origin, so even a 404 allows it.
- A path with a component that is not a plain name, such as `..`, gets 404. A symbolic link inside the folder still works.

## The page

- `main.tsx` is the entry. Inside Tauri, it shows the loader, and starts sclang through `sclang.ts`. After the answer, it imports `App`, the connection and the language client. Then it renders `App` under a `SclangRpcProvider`, with the `SclangService` of the plugins.
- `sclang.ts` holds the start of sclang and its state. `sclang-events.ts` decodes the events of the channel: each stream has a `TextDecoder` of its own, because a chunk can end inside a UTF-8 character.
- `Shell.tsx` is the layout of the window: the editor, the output panel, the status bar, the plugin panel and the loader. They come from `ui-components`:
  - Two `ResizablePanelGroup`s hold the editor over the output panel, 68 and 32, beside the plugin panel, 50 and 50. A drag on a handle resizes them, until the next reload.
  - The output panel is a `LogView`, with a Clear button that empties it.
  - The status bar is a `StatusBar`. `Shell.tsx` gives it the text and the light of the status of the connection: on while sclang is ready, blinking while the page connects, and in the destructive tone otherwise.
  - The loader is a `Spinner` in an `Empty`. A plugin that does not load, and a widget that fails, show a destructive `Alert`.
- The page imports the sheet of `ui-components` before `App.css`, from the `dist` of the package. The window and the controls of the plugins follow the color scheme of the system. `App.css` keeps the font of the window, and takes its colors from the tokens.
- `editor/services.ts` gives the editor GitHub Dark or GitHub Light, by the `color-scheme` that the sheet gives `<html>`: that of its class, else that of the system. When the system or the class of `<html>` changes the scheme, it gives the editor the other theme with `updateUserConfiguration`.
- The sheet holds the preflight of Tailwind CSS, a reset of the defaults of the browser, for the whole page. `App.css` undoes it where the window relies on those defaults, so the window looks as before the sheet:
  - `:root` gets back `line-height: normal` and `tab-size: 8`, which the output panel inherits.
  - Inside Monaco and its menus, a rule of `all: revert` at zero specificity gives back the defaults of the browser. Monaco leaves several properties to them, such as the bullets of lists, the size of headings and the margins of quotes in its hovers. The rules of Monaco still win, because each one is more specific.
  - The smoke test of run-sc-app checks those values.
- `connection.ts` holds the connection of the page, from `connectSclang` of `sclang-rpc`, and the `SclangService` that the plugins share.
- `plugins/` fetches the list at `window.__SC_APP_PLUGINS_URL__` once per page. It creates the runtime of Module Federation with the shared modules of the page, and registers the library of each plugin as a remote. It shows the plugins that did not load, and the problems of the include paths. Then it shows the panel of the layout, `LayoutPanel` of `layout/`.
- The language client waits for the model of the editor before it starts. Otherwise `document.setCurrent` can reach sclang before the model exists: sclang answers `no such document`, and the client stops for the whole page.
- The dev server compiles each `import()` at its start. Rsbuild 2 compiles them lazily by default, and the lazy chunk of `main.tsx` reloads the page at its first load, which starts sclang twice.
- The start of sclang, the connection, the language client, the VS Code services, the plugins and the layout must load once per page. A hot update of one of them reloads the page.

The status bar follows the connection:

```mermaid
stateDiagram-v2
  state "connecting" as connecting
  state "ready" as ready
  state "sclang-gone" as sclang_gone
  state "bridge-gone" as bridge_gone
  state "replaced" as replaced
  state "failed" as failed
  [*] --> connecting
  [*] --> failed: the page has no bridge, or its error
  connecting --> ready: hello answers
  connecting --> sclang_gone: hello fails
  connecting --> bridge_gone: the WebSocket does not open
  ready --> sclang_gone: unreachable
  sclang_gone --> ready: an evaluation succeeds, and hello answers
  ready --> bridge_gone: the WebSocket closes
  sclang_gone --> bridge_gone: the WebSocket closes
  bridge_gone --> ready: a new WebSocket, and hello answers
  bridge_gone --> sclang_gone: a new WebSocket, and hello fails
  ready --> replaced: the bridge closes it with 4002
  replaced --> [*]
```

In `bridge-gone`, the page opens a new WebSocket every second. In `replaced`, it stops, because another page took the bridge.

## The layout

The panel on the right of the window shows a layout: a tree of nodes. A node is an element of the app, which holds other nodes, or a widget of a plugin. `layout.json` keeps the layout, in the shape of the data of Puck:

```json
{
  "version": 1,
  "root": { "props": {} },
  "content": [
    {
      "type": "Section",
      "props": {
        "id": "…",
        "title": "Filter",
        "items": [
          {
            "type": "displays/scope",
            "props": { "id": "…", "zoom": 1, "layout": { "spanCol": 1 } }
          }
        ]
      }
    }
  ]
}
```

- A node is `{ type, props }`. The type of a widget is `<plugin id>/<widget id>`, such as `displays/scope`. The types of the elements are `Grid`, `Flex` and `Section`. A plugin id is lowercase. The type of a widget always holds a `/`, so no widget can take the name of an element.
- `props.id` names the node, once in the layout. `props.layout` holds the fields of its place in its parent. The app keeps both names for itself, so no field of a widget takes them. A widget gets its other props, without `id` and `layout`.
- An element holds its children in a slot, an array of nodes in one of its props. The root holds its nodes in `content`.
- A zone is a place that holds nodes: `{ parent, slot }`, the slot of a node. The zone of the root is `{ parent: null, slot: "content" }`.

| Type      | Fields                               | Slot      | Fields of a child, in `props.layout` |
| --------- | ------------------------------------ | --------- | ------------------------------------ |
| `Grid`    | `numColumns` 1 to 12, `gap`          | `items`   | `spanCol`, `spanRow`, 1 to 12        |
| `Flex`    | `direction` (`row`, `column`), `gap` | `items`   | `grow`, true or false                |
| `Section` | `title`                              | `items`   | none                                 |
| the root  | none                                 | `content` | none: a column                       |

- Without `layout.json`, the layout holds each widget of each plugin once, in a column, with a copy of its default props. The plugins come in the order of the list of the plugins folder, and the widgets in the order of each manifest. The page does not save that first layout. A saved default layout hides a plugin that the user installs later.
- The page reads `layout.json` once per page. If the file does not read or does not parse, the page sets it aside as `layout.invalid.json`. Then it shows the error in an `Alert`, and starts from the default layout. So no save writes over the file with the mistake. If the file cannot go aside, the panel saves nothing until the window loads again, as [The files of the page](#the-files-of-the-page) says.
- A node can have a type that no plugin gives, such as a widget of a plugin that left the plugins folder. Such a node shows a placeholder in its place. The layout keeps its data, and the widget comes back with its plugin.
- `parseLayout` refuses a file of another version, and a node without a type or an id. It also refuses an id twice, and a slot that is not an array of nodes.

### The modes of the panel

The header of the panel switches between two modes, Run and Edit. In the run mode, the panel shows the layout, and its widgets take input. In the edit mode, the user changes the layout:

- A side column of 200 px holds two tabs, Palette and Configure, beside the layout. The palette lists the elements, then the widgets of each plugin, in one group for each plugin.
- A drag of an item of the palette into a zone adds a node there, with its own copy of the default props. A drag of a node moves it. The layout changes once, at the drop. During the drag, an insertion line shows where the drop lands. A drag that ends with Escape or outside every zone changes nothing.
- Each node shows in a frame. A press on a frame selects its node, and opens the Configure tab. The frame of the selected node shows a tag with the title of the node and a Delete button. The Configure tab, the inspector, shows the title and the type of the selected node, a Delete button too, and the fields of the node. [The inspector](#the-inspector) describes them.
- Delete and Backspace remove the selected node and its children. If a field that takes text has the focus, or if the focus is outside the panel, such as in the editor, they do nothing.
- The widgets stay live, inside an `inert` element, so they take no input. A press on a widget reaches its frame, and a drag that starts on a knob does not turn it. The content of an element is not inert, so its zones take drops.
- A zone takes the drops of every node but the nodes that hold it, so no node moves inside itself.
- Each change by the user goes to the saver of `layout.json`. A switch of the mode mounts the widgets again.

The edit mode uses `@dnd-kit/react`, with `useDraggable`, `useDroppable` and `DragOverlay`. The run mode mounts no `DragDropProvider`, so no sensor of dnd-kit listens to the presses on the widgets.

- The edit mode has the sensor of the pointer only. A drag with the keyboard is not part of the first version.
- Each zone finds the drag with `pointerIntersection`, and its `collisionPriority` is its depth. So when zones nest, the deepest zone under the pointer takes the drop, and not the Section around a Grid.
- The index of a drop follows the flow of its zone, which its computed style gives. In a column, such as the root or a Section, the index counts the nodes whose middle is above the pointer. In a row, it counts those whose middle is left of the pointer. In a Grid, it counts the nodes of the rows above the pointer. Then it counts the nodes in the row of the pointer whose middle is left of it.
- The source of a drag stays in its place, and `DragOverlay` follows the pointer. So the boxes of the nodes stay where they are during the drag, and the index counts the node that moves. `move` takes that index.

### The inspector

The Configure tab shows the fields of the type of the selected node, in the order of its `fields`. The label of a field is its `label`, else the name of its prop. Each change goes to the layout at once, with `setProps`, and to the saver. A node of an unknown type shows its type as its title, and no field. Its Delete button works.

| Field type | Control                                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `text`     | An input. Each change of its text is a value.                                                                                                                                                                                                    |
| `number`   | A number input. A number goes in within `min` and `max`. If the input is empty or holds no number, the field keeps the last value. When the input loses the focus, it shows that value again. In an `optional` field, an empty input gives null. |
| `select`   | A select of the labels of the options. It gives the value of the chosen option.                                                                                                                                                                  |
| `radio`    | A toggle group of the labels of the options. It gives the value of the pressed option. A press on the pressed item keeps the value.                                                                                                              |
| `variable` | The name of a ~variable, in an `Autocomplete` of `ui-components`. Its suggestions are the variables of `currentEnvironment`. Any name is a value, also a name that sclang does not declare.                                                      |

- A select and a toggle group work on the index of the option, and give `options[index].value`. So the value keeps its type, such as a boolean, although the value of a toggle group is a string.
- The Layout group edits `props.layout`, the place of the node in its parent. Under a `Grid`, it shows Grid columns and Grid rows, whole numbers from 1 to 12, for `spanCol` and `spanRow`. Under a `Flex`, it shows Flex grow, No or Yes, which give `grow` false or true. Under a `Section` or the root, it does not show. It keeps the members of `props.layout` that it does not show.
- The list of the variables loads at each opening of the suggestions. It asks `roots`, takes the handle of `currentEnvironment`, and asks `inspect` of it. It shows the first page of `inspect`, 100 variables in the order of their names, each with its class and its value.
- The list releases no handle. The quark keeps one handle for each object, for the whole page, and a release drops the handle for every user of the object. A widget writes through the handle of the environment, so a release breaks the widget. A second list creates no new handle.
- If a request of the list fails, the error shows under the field, not in the console. Outside sclang, such as under the fake sclang of the driver of run-sc-app, `roots` answers null, and the field shows that error.

The files of the layout are in `src/layout/`:

| File                                           | What it holds                                                                                                                                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.ts`                                     | The types `LayoutData`, `LayoutNode` and `Zone`, and `parseLayout`. The slots of each element. The pure operations `find`, `insert`, `move`, `remove` and `setProps`. An operation gives a new layout, and keeps the other nodes. |
| `elements/Grid.tsx`, `Flex.tsx`, `Section.tsx` | The components of the elements. Each one renders its slot with `<Slot name="items" />`, with the style of the slot and the style of each child.                                                                                   |
| `elements/elements.ts`                         | The elements: the title, the fields, the default props and the component of each one.                                                                                                                                             |
| `registry.ts`                                  | `registryOf(plugins)`, the elements and the widgets of the plugins by their types, and `defaultLayout(registry)`.                                                                                                                 |
| `LayoutView.tsx`                               | The view of a layout: each node, with its error boundary, the placeholder, and the lazy component of each widget.                                                                                                                 |
| `store.ts`                                     | The commands of the store, `createSaver`, and `openStore`, which sets aside a file that does not read or does not parse.                                                                                                          |
| `LayoutPanel.tsx`, `layout.css`                | The panel: the stored layout, else the default layout, the mode, the selection and the saver of the layout. Plain CSS with the tokens of `ui-components`, because Tailwind CSS does not scan `src/`.                              |
| `edit/EditView.tsx`                            | The edit mode: the `DragDropProvider`, the side column, the insertion line, the drop and the keys of the selection.                                                                                                               |
| `edit/Palette.tsx`, `Zone.tsx`, `Frame.tsx`    | The palette, the zone of the edit mode, which takes drops, and the frame of a node, which selects it and drags it.                                                                                                                |
| `edit/edit-context.ts`                         | The contexts that the edit view gives the zones and the frames: the selection, the ids of the nodes around them, and the insertion line.                                                                                          |
| `edit/insertion.ts`, `edit/drop.ts`            | Pure: `insertionIndex`, the index of a drop in a zone, and `applyDrop`, which turns the end of a drag into `insert` or `move`.                                                                                                    |
| `inspector/Inspector.tsx`                      | The Configure tab: the title, the type and the Delete button of the selected node, the form of its fields, and the Layout group.                                                                                                  |
| `inspector/fields/`                            | The control of each field type: `TextField`, `NumberField`, `SelectField`, `RadioField` and `VariableField`.                                                                                                                      |
| `inspector/variables.ts`                       | `listVariables(sclang)`, the variables of `currentEnvironment`.                                                                                                                                                                   |

- Each node renders inside `<div data-widget="<type>" data-node="<id>">`, the direct child of its zone. That element takes the style of `props.layout` from the parent: the spans in a `Grid`, and `grow` in a `Flex`. A child of a `Flex` with `grow` true takes an equal share of the free space, with `flex: 1 1 0`.
- `LayoutPartsContext` gives the view the two parts that change with the mode: `Zone`, the zone of a slot, and `Frame`, the frame of a node. Without a provider, the view takes those of the run mode: a plain `div` for a zone, and no frame. The edit view gives those of the edit mode: a `DropZone` and a `SelectionFrame` of `ui-components`.
- `LayoutPanel` takes the write function of its saver as a prop. Without it, the panel takes the write that `openStore` answers. If that write is null, the panel saves nothing. A test passes a fake. The page has one saver for each write function, so one for `layout.json`.
- `applyDrop` gets the new node from its caller, and `newNode` of `model.ts` makes it. So `drop.ts` imports no component, and its test compiles without `jsx`.
- `listVariables` gets the service of sclang as a parameter, and `VariableField` gives it the service of `useSclang`. So `variables.ts` imports no component and not `sclang-rpc/react`.
- An error of a node, of its load or of its render, shows in its place. When the props of the node change, the node renders again.
- Each node has its own instance of its component, keyed by its id. So two nodes of one widget never share their state.
- `move` takes the index in the zone before the move. In its own zone, the node lands before the node that holds that index now.
- `.panel` in `App.css` is a column. The panel of the layout fills it, and its body scrolls. The canvas keeps a width of 200 px at least, and the body scrolls sideways in a narrow panel. In the edit mode, the side column and the canvas each scroll on their own.
