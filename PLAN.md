# Piano: IDE per sclang in Tauri, iterazione 1

Alla fine di questo piano `sc-app4` apre una finestra con tre parti: un editor Monaco colorato dalla grammatica TextMate di SuperCollider, una post window e una barra di stato. Cmd+Invio manda la selezione, o la riga del cursore se non c'è selezione, a uno sclang che Tauri avvia all'apertura e chiude all'uscita. La classe sclang del ponte sta in `quarks/ipc` e comunica con Tauri su porte effimere.

Questo file serve per la revisione e per l'esecuzione in una nuova sessione. I fatti marcati "misurato" sono stati provati il 2026-12-01 su questa macchina, con sclang 3.14.1 di `/Applications/SuperCollider.app`, npm 11.16.0 e cargo 1.98.1. La ricerca di partenza è il documento [sclang: IPC, RPC e un'IDE alternativa](https://claude.ai/artifact/UUyfXUC3FooTRfd1seg33d), scheda "Ponte v3".

## Ambito

Dentro questa iterazione:

- editor Monaco tramite `@monaco-editor/react`, con Monaco caricato dal pacchetto npm e non dalla CDN
- evidenziazione con Shiki (`@shikijs/monaco`) e la grammatica `supercollider.tmLanguage.json` della radice
- Cmd+Invio (Ctrl+Invio fuori da macOS) per valutare la selezione o la riga, e Cmd+. per fermare tutto come in SC IDE
- post window con l'output di sclang, e barra di stato con lo stato del processo
- sclang avviato da Tauri su porte effimere, con il percorso letto da `config.json` nella cartella di configurazione dell'app
- la classe `TauriIPC` in `quarks/ipc`, caricata con `--include-path`

Fuori da questa iterazione restano l'apertura e il salvataggio dei file, e la ricompilazione e il riavvio di sclang dall'interfaccia. Restano fuori anche l'inspector, le altre chiamate RPC, il pacchetto di release e i percorsi predefiniti di Windows e Linux.

La post window e la barra di stato non erano nella richiesta. Le aggiungo perché senza di esse l'editor non mostra né i risultati né gli errori.

## Decisioni

| Tema | Scelta | Motivo |
| --- | --- | --- |
| Canale del codice | stdin, con il codice seguito da `0x0c`, come fa SC IDE | Gli errori sono uguali a quelli di SC IDE, con il call stack. Il metodo RPC `eval` invece cattura gli errori a runtime. Lascia anche nel buffer il testo degli errori di sintassi, fino a un `0x1b` su stdin. |
| Porta del ponte | Tauri apre un listener TCP su `127.0.0.1:0` e passa porta e token a sclang con `TAURI_IPC_PORT` e `TAURI_IPC_TOKEN`. sclang si connette con `NetAddr.connect`. | La porta la sceglie il sistema, solo su loopback. |
| Porta UDP di sclang | Tauri cerca una porta UDP libera e la passa con `-u <porta>` | Misurato: con `-u 0` sclang apre una porta effimera (`*:60307`), ma `NetAddr.langPort` vale 0, perché `SC_ComPort.cpp` salva il numero richiesto. |
| Token | 16 byte casuali in esadecimale, anche se questa iterazione non manda richieste | Misurato: sclang ascolta UDP su tutte le interfacce. Senza token la classe accetta `/tauri/ipc` con token vuoto da qualsiasi host, ed `eval` esegue codice. |
| Output di sclang | stdout e stderr nella stessa pipe (`std::io::pipe`) | Un solo lettore conserva l'ordine delle righe. |
| Eventi verso il frontend | un `tauri::ipc::Channel` registrato dal comando `attach`, con un backlog | Il frontend riceve anche l'output arrivato prima che la webview fosse pronta. |
| `evalResult` | `ref` senza handle, con una modifica alla classe (Passo 2) | Ogni handle tiene vivo il suo oggetto finché l'IDE non chiama `release`. Senza la modifica ogni risultato valutato resterebbe in memoria. |
| Gestore dei pacchetti JS | npm con `min-release-age=7` in `.npmrc`, al posto di yarn | yarn 1.22 non ha un limite d'età. Misurato: npm 11.16 lo applica anche alle dipendenze transitive. |
| Lock di Cargo | rigenerato con `--publish-time` uguale a oggi meno 7 giorni | Misurato: il lock attuale ha `tauri 2.13.0`, uscito dopo il 2026-11-24. |
| Motore regex di Shiki | Oniguruma (`shiki/wasm`) | La grammatica usa sintassi Oniguruma: gruppi atomici `(?>…)` e classi POSIX `[[:space:]]`. |
| Tema | `github-dark` di `@shikijs/themes`, una costante in `src/monaco.ts` | La richiesta non indica un tema. |

## Architettura

```
webview (React)                         Rust (Tauri)                          sclang
┌──────────────────────────┐  invoke   ┌──────────────────────────┐  stdin  ┌──────────────────────────────┐
│ Monaco: Cmd+Invio, Cmd+. │ ────────▶ │ comandi eval_code,       │ ──────▶ │ sclang -i tauri -u <udp>     │
│                          │           │ stop_main                │         │   --include-path quarks/ipc  │
│ post window, stato       │ ◀──────── │ Hub: backlog e stato     │ ◀────── │ stdout e stderr, una pipe    │
└──────────────────────────┘  Channel  │ listener 127.0.0.1:<tcp> │ ◀────── │ TauriIPC: NDJSON su TCP      │
                                       └──────────────────────────┘         └──────────────────────────────┘
```

All'avvio Rust legge la configurazione, apre il listener TCP, sceglie la porta UDP e il token, poi avvia sclang. Quattro thread leggono l'output, scrivono su stdin, ricevono le notifiche del ponte e aspettano l'uscita del processo. Tutti gli eventi passano dall'`Hub`, che tiene il backlog e lo stato corrente e li inoltra al `Channel` del frontend.

## Contratti

### Avvio di sclang

```
<sclangPath> -i tauri -u <udpPort> --include-path <repo>/quarks/ipc
env:    TAURI_IPC_PORT=<tcpPort>  TAURI_IPC_TOKEN=<32 caratteri esadecimali>
stdin:  pipe
stdout: pipe condivisa con stderr
```

- `-i tauri` compila le cartelle `scide_tauri` e disattiva readline. Il nome deve essere minuscolo.
- `--include-path` si aggiunge ai percorsi di `sclang_conf.yaml` dell'utente, quindi i quark dell'utente restano caricati. Lo `startup.scd` dell'utente viene eseguito, come in SC IDE.
- In questa iterazione `<repo>/quarks/ipc` è `concat!(env!("CARGO_MANIFEST_DIR"), "/../quarks/ipc")`.
- sclang prova la porta UDP indicata e, se è occupata, le nove successive (`SC_ComPort.cpp`). La porta vera arriva in `ready.params.langPort`.

### stdin

- Valutazione: il codice in UTF-8 seguito da `0x0c`. sclang stampa `-> risultato`.
- Cmd+.: `thisProcess.stop` seguito da `0x1b`, come `ScProcess::stopMain` di SC IDE.
- Uscita: `0.exit` seguito da `0x1b`, poi la chiusura di stdin. Misurato: sclang esce con codice 0 dopo 0,02 s. Se è ancora vivo dopo 2 s, Rust lo uccide.
- sclang riconosce `0x0c`, `0x1b` e `0x18` in qualunque punto dello stream. Per questo Rust li toglie dal codice dell'utente prima di inviarlo.
- Misurato: quando stdin si chiude, sclang esce da solo dopo 0,02 s (`SCLang Input: EOF. Will quit.`). Così sclang non resta vivo se l'app va in crash. In entrambi i casi gira `Main:shutdown`, che chiama `Server.quitAll` (misurato con un `ShutDown.add`).

### Canale TCP

sclang manda righe NDJSON con notifiche JSON-RPC 2.0:

```json
{"jsonrpc":"2.0","method":"ready","params":{"protocol":3,"version":"3.14.1","ide":"tauri","langPort":57134,"pid":4242,"transport":"tcp","methods":["classInfo","classes","eval","hello","inspect","perform","pin","release","roots","subscribe","unpin","unsubscribe","watchEnvironment"],"apis":[]}}
{"jsonrpc":"2.0","method":"evalResult","params":{"code":"1 + 2","ref":{"class":"Integer","string":"3","expandable":false,"value":3}}}
```

- `ready` arriva a ogni connessione. `evalResult` arriva dopo ogni valutazione con `0x0c`, perché `interpretPrintCmdLine` chiama `codeDump` dopo aver eseguito il codice (`Kernel.sc`). Non arriva con `0x1b`, né dopo un errore a runtime, che interrompe il metodo.
- Misurato: dopo un errore di sintassi `evalResult` arriva con il valore `nil`, perché `compile` restituisce `nil` e `interpretPrintCmdLine` continua. Per lo stesso motivo la post mostra `-> nil`.
- Una ricompilazione chiude la connessione, per esempio con `thisProcess.recompile` scritto nel buffer. Poi la classe si riconnette alla stessa porta in circa 0,2 s. Per questo il listener accetta connessioni in ciclo.
- Questa iterazione non manda richieste. Il formato delle richieste per le iterazioni successive è nella scheda "Tipi e ponte v2" del documento di ricerca: OSC `/tauri/ipc` con tag `,sb`, preceduto dalla lunghezza in `u32` big-endian sullo stesso TCP.

### Eventi da Rust al frontend

```rust
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SclangEvent {
    Post { text: String },
    Status { status: Status },
    Notification { method: String, params: serde_json::Value },
}

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Status {
    Starting,
    Ready { lang_port: u16, version: String },
    Exited { code: Option<i32> },
    Failed { message: String },
}
```

```ts
export type Status =
  | { state: "starting" }
  | { state: "ready"; langPort: number; version: string }
  | { state: "exited"; code: number | null }
  | { state: "failed"; message: string };

export type SclangEvent =
  | { type: "post"; text: string }
  | { type: "status"; status: Status }
  | { type: "notification"; method: string; params: unknown };
```

Regole dell'`Hub`:

- `attach` manda prima il backlog come un solo `post` e poi lo stato corrente. Dopo registra il nuovo `Channel` al posto del precedente. Tutto avviene sotto lo stesso mutex, quindi nessun evento va perso o arriva due volte.
- Il backlog tiene gli ultimi 256 KiB di output e li taglia su un confine di carattere.
- `exited` e `failed` sono stati finali: nessuno stato successivo li sovrascrive. Per esempio, lo `starting` della chiusura del TCP dopo l'uscita del processo non cambia lo stato.
- Una notifica `ready` imposta lo stato `ready` con `langPort` e `version` presi dai `params`. L'`Hub` la inoltra anche come `notification`.

### Comandi Tauri

| Comando | Argomenti | Effetto |
| --- | --- | --- |
| `attach` | `on_event: Channel<SclangEvent>` | Registra il canale degli eventi del frontend. |
| `eval_code` | `code: String` | Toglie `0x0c`, `0x1b` e `0x18`, poi scrive il codice seguito da `0x0c` su stdin. Restituisce un errore se lo stato è `exited` o `failed`. |
| `stop_main` | nessuno | Scrive `thisProcess.stop` seguito da `0x1b`. Restituisce lo stesso errore di `eval_code`. |

La scrittura su stdin passa da un thread dedicato con un `mpsc::Sender<Vec<u8>>`. Così un sclang occupato non blocca il thread che serve il comando.

### Configurazione

Il file è `app.path().app_config_dir()/config.json`, cioè `~/Library/Application Support/com.nick.sc-app/config.json`:

```json
{ "sclangPath": "/Applications/SuperCollider.app/Contents/MacOS/sclang" }
```

Se il file manca, Rust lo crea con questo valore. Se il JSON non è valido o sclang non si avvia, lo stato diventa `failed`. Il messaggio contiene il percorso del file di configurazione. L'utente corregge il file e riapre l'app.

## Passi

Ogni passo finisce con la sua verifica e con un commit sul branch. Le build e i test di Cargo seguono le regole globali su `ps`, `memory_pressure -Q` e `/usr/bin/time -l`.

### Passo 0: branch

1. Crea il branch `feat/sclang-ide` da `main`.
2. Fai il primo commit con `supercollider.tmLanguage.json` (già in stage), `PLAN.md` e `plan-assets/`.

### Passo 1: dipendenze e regola dei 7 giorni

1. Crea `.npmrc` con `min-release-age=7` e `save-exact=true`.
2. In `src-tauri/tauri.conf.json` sostituisci `yarn dev` e `yarn build` con `npm run dev` e `npm run build`.
3. Togli il plugin opener, che il template usa solo per la demo:
   - `tauri-plugin-opener` da `src-tauri/Cargo.toml`
   - `@tauri-apps/plugin-opener` da `package.json`
   - `opener:default` da `src-tauri/capabilities/default.json`
   - `.plugin(tauri_plugin_opener::init())` da `src-tauri/src/lib.rs`
4. Aggiungi le dipendenze del frontend con `npm install monaco-editor @monaco-editor/react shiki @shikijs/monaco @shikijs/themes`.
5. Aggiungi `getrandom = "0.4"` a `src-tauri/Cargo.toml`. Il lock contiene già `getrandom 0.4.3`.
6. Rigenera il lock di Cargo con le sole versioni uscite da almeno 7 giorni:
   ```sh
   cd src-tauri
   CUTOFF=$(date -u -v-7d +%Y-%m-%dT%H:%M:%SZ)
   __CARGO_TEST_CHANNEL_OVERRIDE_DO_NOT_USE_THIS=nightly cargo generate-lockfile -Zunstable-options --publish-time "$CUTOFF"
   ```
   L'opzione `--publish-time` è instabile. La variabile d'ambiente la abilita sul cargo stabile, senza installare un nightly. L'alternativa è installare un nightly datato di almeno 7 giorni.

Verifica:

- Misurato con cutoff 2026-11-24:
  - Cargo risolve `tauri 2.12.7`, `tauri-build 2.7.6`, `wry 0.57.3` e `tao 0.37.3`.
  - npm risolve `@tauri-apps/api 2.12.5`, `@tauri-apps/cli 2.12.6`, `monaco-editor 0.58.0`, `@monaco-editor/react 4.7.0`, `shiki`, `@shikijs/monaco` e `@shikijs/themes 4.6.0`, `vite 8.3.8` e `react 19.3.1`.

  Con una data successiva le versioni possono essere più recenti.
- `npm run tauri info` mostra `tauri` e `@tauri-apps/api` con la stessa versione minore.
- `npm run build` e poi `cargo build` in `src-tauri` riescono.

### Passo 2: la classe in `quarks/ipc`

1. Copia `plan-assets/TauriIPC.sc` in `quarks/ipc/scide_tauri/TauriIPC.sc`. Tutto il codice sclang deve stare sotto `scide_tauri` (vedi Trappole).
2. Applica la modifica di `evalResult`:
   ```diff
   -        dumpFunc = dumpFunc ?? {{ |code, result| this.notify(\evalResult, (code: code, ref: this.describe(result))) }};
   +        dumpFunc = dumpFunc ?? {{ |code, result| this.notify(\evalResult, (code: code, ref: this.describe(result, false))) }};
   ```
   ```diff
   -    *describe { |obj|
   +    *describe { |obj, withHandle = true|
   ```
   ```diff
   -        if (this.isScalar(obj).not) { ref[\handle] = objects[obj] ?? { this.newHandle(obj) } };
   +        if (withHandle and: { this.isScalar(obj).not }) { ref[\handle] = objects[obj] ?? { this.newHandle(obj) } };
   ```

Verifica: il test d'integrazione del Passo 3 controlla che l'`evalResult` di `[1, 2]` arrivi senza `handle`.

### Passo 3: backend Rust

File in `src-tauri/src/`:

| File | Contenuto |
| --- | --- |
| `config.rs` | `Config { sclang_path }` in camelCase, e `load_or_create(dir) -> Result<(Config, PathBuf), String>` |
| `hub.rs` | `SclangEvent`, `Status`, e `Hub` con backlog, stato e un sink `Box<dyn Fn(SclangEvent) + Send + Sync>` |
| `sclang.rs` | `Sclang::start(sclang_path, ipc_dir, hub)`, `eval`, `stop_main` e `shutdown`. Contiene anche la scelta delle porte, il token, il filtro dei byte di controllo e il decoder UTF-8 a blocchi. |
| `lib.rs` | `setup` che avvia sclang e registra lo stato, i tre comandi, e `RunEvent::Exit` che chiama `shutdown` |

Dettagli:

1. `Sclang::start`:
   - apre `TcpListener::bind("127.0.0.1:0")`
   - sceglie la porta UDP con `UdpSocket::bind("0.0.0.0:0")`, legge la porta e chiude il socket
   - crea il token con `getrandom::fill` su 16 byte
   - crea la pipe con `std::io::pipe()`, avvia sclang e lascia cadere il `Command` subito dopo `spawn` (vedi Trappole)
   - tiene il `Child` in un `Arc<Mutex<Child>>`, così `shutdown` può ucciderlo
2. I thread:
   - output: legge la pipe a blocchi di 8 KiB, decodifica UTF-8 tenendo da parte i byte di un carattere spezzato, e manda `post` all'`Hub`
   - stdin: riceve dal canale `mpsc` e scrive su `ChildStdin`. Termina quando il canale si chiude.
   - ponte: accetta connessioni in ciclo, legge righe NDJSON e passa le notifiche all'`Hub`. Su EOF imposta `starting`.
   - attesa: controlla `try_wait` ogni 100 ms, e all'uscita imposta `exited` con il codice
3. `shutdown(timeout)` scrive `0.exit` seguito da `0x1b`, chiude il canale di stdin, aspetta fino a `timeout` (2 s) e poi uccide il processo. Una seconda chiamata non fa nulla.
4. Se la configurazione o l'avvio falliscono, `setup` registra comunque l'`Hub`, con lo stato `failed`. L'app non deve andare in panic.

Test con `cargo test`:

- `config.rs`: un file mancante viene creato con il valore predefinito. Un JSON non valido dà un errore che contiene il percorso.
- `hub.rs`: `attach` riceve backlog e stato prima degli eventi nuovi. Il backlog taglia su un confine di carattere. `starting` non sovrascrive `exited`.
- `sclang.rs`: i byte `0x0c`, `0x1b` e `0x18` vengono tolti. Un carattere UTF-8 diviso fra due blocchi esce intero.
- `sclang.rs`, un test `#[ignore]` con lo sclang vero, che prende il percorso da `SCLANG` o usa quello predefinito di macOS. Si lancia con `cargo test -- --ignored` e controlla che:
  - `ready` arrivi entro 60 s, con `langPort` fra la porta scelta e la nona successiva
  - `eval("1 + 2")` produca `-> 3` nella post e un `evalResult` con `value` 3
  - `eval("[1, 2]")` produca un `evalResult` senza `handle`
  - dopo `shutdown` il processo esca entro 2 s

  Il test non avvia scsynth.

### Passo 4: frontend

File in `src/`:

| File | Contenuto |
| --- | --- |
| `monaco.ts` | configurazione di Monaco e Shiki. Esporta la promessa `monacoReady` e la costante `THEME`. |
| `sclang.ts` | i tipi `Status` e `SclangEvent`, e le funzioni `attach(onEvent)`, `evalCode(code)` e `stopMain()` |
| `protocol.ts` | copia di `plan-assets/ipc.ts`, con `ref: Omit<ObjectRef, "handle">` nella notifica `evalResult` |
| `CodeEditor.tsx` | `<Editor>` montato dopo `monacoReady`, con le azioni Valuta e Ferma |
| `PostWindow.tsx` | un `<pre>` che aggiunge il testo, tiene gli ultimi 200 000 caratteri e scorre in fondo se l'utente era già in fondo |
| `App.tsx`, `App.css` | layout a colonna: editor, post window, barra di stato |

`monaco.ts`, scritto sugli `exports` e sui tipi delle versioni del Passo 1:

```ts
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { loader } from "@monaco-editor/react";
import { createHighlighterCore, type LanguageRegistration } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import { shikiToMonaco } from "@shikijs/monaco";
import grammar from "../supercollider.tmLanguage.json";

export const THEME = "github-dark";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
loader.config({ monaco });

export const monacoReady = (async () => {
  const highlighter = await createHighlighterCore({
    themes: [import("@shikijs/themes/github-dark")],
    langs: [{ ...(grammar as unknown as LanguageRegistration), name: "supercollider" }],
    engine: createOnigurumaEngine(import("shiki/wasm")),
  });
  monaco.languages.register({ id: "supercollider", extensions: [".scd", ".sc"] });
  shikiToMonaco(highlighter, monaco);
})();
```

- Il worker si importa da `monaco-editor/editor/editor.worker`. In 0.58.0 la mappa `exports` traduce `./*` in `./esm/vs/*.js`, quindi il vecchio percorso `monaco-editor/esm/vs/...` non si risolve.
- Il `name` della grammatica deve essere uguale all'id della lingua in Monaco. La grammatica dichiara `SuperCollider`, quindi il codice lo sostituisce con `supercollider`.
- I tipi di `@shikijs/monaco` importano `monaco-editor-core`, che non è installato. Con `skipLibCheck` quel parametro diventa `any`. Se `tsc` dà errore, il cast va solo su quell'argomento.

`CodeEditor.tsx`:

- opzioni: `automaticLayout: true` e `minimap: { enabled: false }`
- testo iniziale: un esempio breve, per esempio `"Ciao da sclang".postln;` e un blocco tra parentesi
- azione Valuta su `KeyMod.CtrlCmd | KeyCode.Enter`:
  1. prende il testo della selezione principale, oppure la riga del cursore se la selezione è vuota
  2. se il testo è vuoto, non fa nulla
  3. chiama `evalCode`
  4. evidenzia l'intervallo valutato per 200 ms con una decorazione
- azione Ferma su `KeyMod.CtrlCmd | KeyCode.Period`: chiama `stopMain`

`App.tsx` chiama `attach` in un `useEffect` con un flag `active`, che la funzione di pulizia mette a `false`. In sviluppo React StrictMode esegue l'effetto due volte. Il flag scarta gli eventi del primo canale, così il backlog arriva una volta sola.

La barra di stato mostra uno di questi testi:

- `sclang: avvio…`
- `sclang <version> · UDP <langPort>`
- `sclang terminato (codice <code>)`
- `errore: <message>`

Togli la demo del template:
- il comando `greet` e il form
- i loghi, `src/assets/react.svg`, `public/vite.svg` e `public/tauri.svg`
- il link all'icona in `index.html`

In `tauri.conf.json` porta la finestra a 1100 × 750.

Verifica: `npm run build`, cioè `tsc` e `vite build`, riesce.

### Passo 5: prova completa

Avvia l'app con `npm run tauri dev` e controlla questi punti:

1. La post window mostra la compilazione della libreria di classi, e la barra di stato passa a `sclang 3.14.1 · UDP <porta>`.
2. Seleziona `"ciao".postln` e premi Cmd+Invio. La post mostra `ciao` e `-> ciao`, e la selezione lampeggia.
3. Senza selezione, con il cursore sulla riga `1 + 2`, Cmd+Invio dà `-> 3` e non inserisce una riga nuova.
4. Un blocco tra parentesi su più righe, con `var a = 1;` e `a + 1`, dà `-> 2` quando lo selezioni e premi Cmd+Invio.
5. `1 +` produce l'errore di sintassi nella post, seguito da `-> nil`, e l'editor continua a funzionare.
6. `nil.foo` produce `ERROR: Message 'foo' not understood.` con il call stack.
7. Valuta `fork { loop { 0.5.wait; "tick".postln } }`, poi premi Cmd e punto. I tick si fermano, e il menu Quick Fix di Monaco non si apre.
8. Parole chiave, classi, `~variabili`, simboli, stringhe e commenti hanno colori diversi.
9. Chiudi la finestra. Entro 2 s `pgrep -fl "sclang -i tauri"` non trova nulla.
10. Riapri l'app e lancia `kill -9` sul suo processo. sclang esce da solo.
11. Metti un `sclangPath` sbagliato in `config.json` e riapri l'app. La barra di stato mostra l'errore con il percorso del file. Dopo la prova ripristina il valore.

### Passo 6: `CLAUDE.md`, `AGENTS.md` e pulizia

1. Scrivi `CLAUDE.md` con:
   - i comandi: `npm run tauri dev`, `npm run build`, `cargo test` e `cargo test -- --ignored`
   - la regola dei 7 giorni: `.npmrc` e il comando di Cargo del Passo 1
   - dove stanno la classe sclang e la configurazione
   - un rimando a questo piano e al documento di ricerca per il protocollo
2. Crea `AGENTS.md` come link simbolico relativo a `CLAUDE.md`.
3. Cancella `plan-assets/`. La classe ora sta in `quarks/ipc` e i tipi in `src/protocol.ts`.
4. Fai il commit.

### Passo 7: PR

Dopo la conferma dell'utente, fai il push di `feat/sclang-ide` e apri un PR verso `main`.

## Trappole note

- Dopo `spawn` il processo dell'app non deve tenere una copia della pipe di output. Se la tiene, il lettore non vede mai EOF. Basta costruire il `Command` in un'espressione temporanea, oppure lasciarlo cadere subito dopo `spawn`.
- `--include-path` finisce nella configurazione in memoria di sclang. Se l'utente installa un quark da questa IDE, `Quarks.link` chiama `LanguageConfig.store`, che scrive anche `quarks/ipc` nel suo `sclang_conf.yaml` (`Quarks.sc`, `SC_LanguageConfig.cpp`). SC IDE resta indifferente solo finché tutto il codice sta sotto `scide_tauri`, perché quella cartella si compila solo con `-i tauri`.
- Nei default di Monaco Cmd+Invio inserisce una riga sotto, e Cmd+. apre Quick Fix. Le azioni registrate con `addAction` devono prevalere: i punti 3 e 7 del Passo 5 lo controllano.
- Qualsiasi processo locale può connettersi al listener TCP e mandare un falso `ready`. Il rischio è basso, perché la porta è effimera e solo su loopback. Una versione successiva può legare la connessione al token.
- Senza `loader.config({ monaco })`, `@monaco-editor/react` scarica Monaco da jsDelivr.

## Dopo questa iterazione

- un comando `rpc` in Rust, con le richieste OSC sullo stesso TCP, per l'inspector, `roots` e `perform`
- Cmd+Invio senza selezione che valuta il blocco tra parentesi, come in SC IDE
- riavvio e ricompilazione dall'interfaccia, apertura e salvataggio dei file, e `quarks/ipc` come risorsa del bundle

## Allegati

- `plan-assets/TauriIPC.sc`: la classe v3, 398 righe, provata con 147 controlli contro sclang 3.14.1. È copiata dalla sezione "Codice della classe" della scheda "Ponte v3".
- `plan-assets/ipc.ts`: i tipi TypeScript del protocollo v3, verificati con `deno check` sui messaggi registrati.

I due file servono ai Passi 2 e 4. Il Passo 6 li cancella.
