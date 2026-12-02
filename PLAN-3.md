# Piano: il language server nell'editor, iterazione 3

## Contesto

L'editor deve offrire le funzioni del quark LanguageServer: completamento, help al passaggio del mouse, firma dei metodi, definizioni, riferimenti, simboli, pieghe e lenti. `PLAN-3-1.md`, `PLAN-3-2.md` e `PLAN-3-3.md` raccolgono le misure e le decisioni. Questo è il piano d'implementazione.

Indicazioni dell'utente per questa versione:

- Posso eseguire liberamente `npm run quark:install` e `npm run quark:uninstall`.
- Del quark API serve solo ciò che usiamo, fatto meglio, riusando le funzioni che il nostro quark ha già.
- Una divisione migliore in moduli del nostro quark è benvenuta.
- Il manifesto `.quark` porta lo username GitHub `nicmell` e una descrizione scritta da me.

## Decisioni

- LSP passa sul ponte TCP, senza UDP: `LSPConnection` nasce senza `start`, i messaggi entrano con `prOnReceived` ed escono da un nostro oggetto al posto di `socket`.
- Il quark diventa `quarks/TauriIPC`, installato in sclang e mai passato con `--include-path`. Non ha dipendenze.
- `TauriAPI` è il registro dei metodi. I metodi nuovi sono file `apis/<nome>.tauri.scd`. I 16 metodi di oggi restano metodi `rpc_*` di classi, registrati sotto `tauri`, con i nomi di oggi. Il protocollo resta il 3.
- `Document` e `LSPDocument` sono classi nostre, con una vista del testo in unità UTF-16 per il language server.
- L'editor passa a `@codingame/monaco-vscode-editor-api` 37.6 con monaco-languageclient 11.0.3, nel modo "extended". La grammatica e il tema di oggi diventano un'estensione VS Code, e Shiki esce.
- Il language client parte solo se `lsp.available` risponde di sì.
- La ricompilazione della libreria di classi resta fuori.

## Il quark `quarks/TauriIPC`

### File

```
quarks/TauriIPC/
  TauriIPC.quark
  README.md
  apis/lsp.tauri.scd          lsp.available, lsp.start, lsp.message
  apis/document.tauri.scd     document.setCurrent
  scide_tauri/
    TauriIPC.sc       TauriIPCError, trasporti, JSON-RPC, JSON, hello, methods, apis
    TauriAPI.sc       registro, smistamento, caricamento dei file apis/
    TauriObjects.sc   handle, descrizioni, target, valori, e i metodi sugli oggetti
    TauriLang.sc      eval, history, classes, classInfo
    TauriLSP.sc       TauriLSP e TauriLSPSocket
    Document.sc       Document
    LSPDocument.sc    LSPDocument, LSPDocumentView, LSPDocumentChange
```

### Divisione di `TauriIPC.sc`, oggi 411 righe

| Oggi in `TauriIPC` | Dopo |
| --- | --- |
| `autoStart`, `startTCP`, `startSocket`, `start`, `stop`, `send`, `notify`, primitive `prConnect`, `prSend` | `TauriIPC` |
| `ipc`, `fail`, `param`, `info`, `toJSON`, `quote`, `rpc_hello`, `rpc_methods`, `rpc_apis` | `TauriIPC` |
| `dispatch`, `methodNames`, `registerAPI`, `apiPaths` | `TauriAPI` |
| `resolve`, `describe`, `newHandle`, `isScalar`, `isExpandable`, `children`, `plain`, `changed`, `snapshot`, `decode`, `extra`, i describer | `TauriObjects` |
| `rpc_inspect`, `perform`, `release`, `roots`, `pin`, `unpin`, `subscribe`, `unsubscribe`, `watchEnvironment` | `TauriObjects` |
| `rpc_eval`, `history`, `classes`, `classInfo` | `TauriLang` |
| `environment(document)` e la classvar `documents` | `Document`: ogni documento ha il suo `envir` |

- `TauriIPC.addDescriber` resta come porta pubblica verso `TauriObjects`, perché i test e l'utente la usano.
- `TauriIPC.stop` chiama `TauriObjects.reset` per handle, sottoscrizioni e `watchEnvironment`.

### `TauriAPI`

- **Registro:** nomi di spazio, ognuno con selettori e funzioni. `*add(nome, selettore, funzione)`, `*addAll(nome, funzioni)` e `*expose(nome, classe)`, che registra i metodi `rpc_*` di una classe.
- **Chiamata:** ogni funzione è `{ |reply, params| }`. Un metodo senza punto, come `eval`, vale `tauri.eval`.
- **Errori:** riusa `TauriIPCError`, `TauriIPC.fail` e `TauriIPC.param`. Un `TauriIPCError` porta il suo codice, ogni altro errore diventa -32000.
- **Risposta unica:** `reply` manda la risposta una volta sola, anche se il gestore la chiama due volte o lancia un errore dopo.
- **File:** all'avvio carica `apis/*.tauri.scd` da `Main.packages`. Il nome di spazio è il nome del file fino al primo punto. Un file con un errore scrive il percorso nella post window, e gli altri file si caricano lo stesso.
- **Elenchi:** `hello.methods` elenca i selettori di `tauri`. `apis` elenca i metodi degli altri nomi di spazio, in ordine.
- **Lasciato fuori dal quark API:** la parte OSC, `JSON.sc` e `RPC.sc`. Restano fuori anche le varianti `sync` e `call`, `exposeMethods`, `doesNotUnderstand` e i file `apis/` predefiniti.

### Documenti

- **`Document`:** `allDocuments` per URI, `current`, e per ogni documento `quuid`, `title`, `isEdited`, `path` ed `envir`. `envir` nasce alla prima richiesta, come oggi `Environment(32, nil, topEnvironment)`.
- **`Document.findByQUuid(uri)`:** restituisce il documento, e lo crea se manca. `eval` con `document` e i target `env` con `document` usano il suo `envir`. La radice `documents` di `roots` diventa `Document.allDocuments`.
- **`LSPDocument`:** tiene il testo vero in UTF-8, con `languageId`, `version` e `isOpen`. Applica le modifiche incrementali convertendo le posizioni UTF-16 in byte.
- **`LSPDocument.findByQUuid(uri)`:** è il punto d'ingresso del language server, e restituisce la `LSPDocumentView` del documento.
- **`LSPDocumentView`:** offre `getLine`, `charRangeForLine`, `string`, `text`, `path`, `version` ed `envir` con un byte per ogni unità UTF-16. Ogni carattere non ASCII diventa uno spazio, o due fuori dal BMP. Inoltra al documento `initFromLSP`, `applyChange`, `isOpen_` e `documentWasSaved`.
- **`LSPDocumentChange`:** come nel quark, con `isWholeDocument`.
- **Prototipo:** la versione provata nelle misure è nella cartella temporanea della sessione, `probe_docs/scide_tauri/ProbeDocument.sc`.

### `TauriLSP`

- **`available`:** `\LSPConnection.asClass.notNil`.
- **`start(capacità)`:** se manca LanguageServer, lancia `TauriIPCError(-32000, ...)`. Altrimenti:
  - crea `LSPConnection([\inPort -> 0, \outPort -> 0])` senza `start`, quindi senza porte
  - mette un `TauriLSPSocket` al posto di `socket` con `instVarPut`
  - registra i provider con `InitializeProvider(conn, ()).addProviders(capacità, risultato)`
  - restituisce le capacità del server, senza `selectionRangeProvider`, `documentFormattingProvider` e `documentOnTypeFormattingProvider`.
- **Seconda chiamata:** `start` restituisce le capacità salvate.
- **`receive(messaggio)`:** aggiunge l'intestazione `Content-Length` in byte e chiama `prOnReceived`.
- **`TauriLSPSocket`:** risponde a `sendRaw`. Ricompone i pezzi da 6000 caratteri, e per ogni messaggio intero chiama `TauriIPC.notify(\lsp, (message: json))`.
- **Riferimenti:** le classi di LanguageServer compaiono solo dentro i metodi di `TauriLSP`. Così il quark compila anche senza LanguageServer.

### File `apis/`

```supercollider
// apis/lsp.tauri.scd
(
    available: { |reply| reply.value(TauriLSP.available) },
    start: { |reply, params| reply.value(TauriLSP.start(TauriIPC.param(params, "capabilities"))) },
    message: { |reply, params| TauriLSP.receive(TauriIPC.param(params, "message")); reply.value(nil) }
)
```

`apis/document.tauri.scd` ha `setCurrent`, che imposta `Document.current` con il documento di `uri`. I file nominano solo classi nostre.

### Manifesto e installazione

```supercollider
(
    name: "TauriIPC",
    summary: "Bridge between sclang and the sc-app IDE: JSON-RPC over TCP for evaluation, object inspection, documents and the LanguageServer quark.",
    author: "nicmell",
    version: "0.1.0",
    url: "https://github.com/nicmell/sc-app4",
    since: "2026",
    dependencies: [],
    isCompatible: { Main.versionAtLeast(3, 14) }
)
```

- `isCompatible` chiede la 3.14, perché `perform` usa `performArgs`.
- `scripts/quark.mjs install|uninstall` esegue sclang con `Quarks.install(<cartella assoluta>)` o `Quarks.uninstall("TauriIPC")`, poi `0.exit`. L'installazione toglie prima un collegamento a un'altra cartella.
- `package.json` aggiunge `quark:install` e `quark:uninstall`. `SCLANG` cambia il percorso di sclang, come per i test.

## Il core Rust

- **`sclang.rs`:**
  - `IPC_DIR` sparisce, e l'app non passa più `--include-path`.
  - `Sclang::start` riceve anche un file di configurazione facoltativo per `-l`, usato solo dai test.
  - Se sclang scrive `*** Welcome to SuperCollider` e il ponte non si collega entro 1 s, lo stato diventa `Failed`, con il comando di installazione.
  - Un nuovo `Sclang::notify(method, params)` manda una notifica sul ponte.
- **`rpc.rs`:** `notify(method, params)` scrive un frame senza `id`. `connected()` dice se il ponte è collegato.
- **`hub.rs`:**
  - Se `ready` porta un `protocol` diverso da 3, lo stato diventa `Failed`.
  - Le notifiche `lsp` vanno al gestore LSP e non al canale `attach`.
- **`lsp.rs`, nuovo:** la sessione LSP. Il ponte sta dietro un tratto `LspBridge`, con `start` e `send`, così i test usano un ponte finto.
  - `initialize`: alla prima volta chiama `lsp.start` con `params.capabilities`. Risponde con `{ capabilities, serverInfo }` e salva il risultato per le volte successive.
  - `initialized` ed `exit` non partono. `shutdown` riceve `null` da Rust.
  - Ogni altro messaggio va a sclang come `lsp.message`, con il JSON in una stringa.
  - Una richiesta senza risposta entro 10 s riceve l'errore -32803 (`RequestFailed`).
  - I messaggi di sclang arrivano al frontend su un canale Tauri.
- **`lib.rs`:**
  - `AppState` ha la sessione LSP.
  - Comandi nuovi: `lsp_attach(on_message)`, `lsp_send(message)` e `read_source(path)`.
  - `read_source` legge solo file `.sc` con un percorso assoluto.

## Il frontend

- **Dipendenze:**
  - Escono `@monaco-editor/react`, `shiki` e `@shikijs/monaco`.
  - `monaco-editor` diventa `npm:@codingame/monaco-vscode-editor-api@37.6.x`, anche in `overrides`.
  - Entrano `monaco-languageclient` 11.0.3 e `@codingame/monaco-vscode-api` 37.6.x.
  - `vscode-languageserver-protocol` entra tra le dipendenze di sviluppo, per i tipi.
  - Restano `@shikijs/themes`, che dà il tema github-dark, e `tokenizr`.
  - Le versioni sono esatte, e `.npmrc` applica la regola dei 7 giorni.
- **`src/monaco.ts`:** avvia `MonacoVscodeApiWrapper` una volta, fuori dai componenti, perché `StrictMode` esegue due volte gli effetti.
  - Usa il modo "extended" e la vista `EditorService`.
  - Registra un'estensione con `supercollider.tmLanguage.json` (`source.supercollider`) e il tema github-dark.
  - Le impostazioni utente scelgono il tema e la minimappa spenta. Attivano anche le anteprime delle definizioni (`editor.definitionLinkOpensInPeek`).
  - I worker dell'editor e di TextMate arrivano da import Vite `?worker&url`, dati a `useWorkerFactory` di monaco-languageclient.
- **`src/CodeEditor.tsx`:** un componente nostro con `monaco.editor.create` e un modello creato una volta. Le azioni Cmd+Invio e Cmd+. restano quelle di oggi.
- **`src/lsp.ts`, nuovo:**
  - `startLanguageClient()` chiama `rpc("lsp.available")`, e si ferma se la risposta è no.
  - Il trasporto è `TauriMessageReader` sul canale di `lsp_attach` e `TauriMessageWriter` su `lsp_send`. Le classi base sono `AbstractMessageReader` e `AbstractMessageWriter`.
  - Il client è un `MonacoLanguageClient` con `documentSelector` per `supercollider`.
  - Registra il comando `supercollider.evaluateSelection` delle lenti, che valuta la regione con `evalCode`.
  - Chiama `document.setCurrent` con l'URI del modello.
- **File in sola lettura:** un provider del file system per gli URI `file://` legge con `read_source`. F12 e Cmd+clic mostrano la definizione in anteprima.
- **Tipi:**
  - `protocol.ts` aggiunge `ApiMethods` (`lsp.available`, `lsp.start`, `lsp.message`, `document.setCurrent`) e la notifica `lsp`.
  - `rpc()` in `sclang.ts` accetta anche questi nomi.
  - Il controllo dei messaggi registrati (`Exchange`) li accetta.

## Test

- **Rust, unità:**
  - `rpc.notify` e `connected`.
  - L'instradamento di `lsp` e il controllo di `protocol` nel hub.
  - La sessione LSP con un ponte finto: `initialize` con `lsp.start` e poi dalla cache, `shutdown`, `exit`, l'inoltro, le risposte di sclang e il timeout.
- **Ponte con sclang vero** (`bridge_tests.rs`, `npm run test:bridge`):
  - I 24 test di oggi, senza `IPC_DIR`. L'avvio fallisce subito con un messaggio se manca il quark. `apis` ora elenca i metodi nuovi.
  - Quark mancante: un `-l` temporaneo con `includePaths: []` porta allo stato `Failed` con il comando di installazione.
  - `lsp.available`, `lsp.start` con capacità senza selectionRange e formattazione, e lo stesso risultato alla seconda chiamata.
  - `lsp.message`: `didOpen`, hover, completamento ricomposto da più pezzi, firma, simboli, pieghe e lenti.
  - Righe con `è` ed emoji, modifica incrementale riletta con `Document.findByQUuid(uri).text`, e un documento da 200 KB.
  - Nessun `***LSP READY***`, cioè nessuna porta UDP. Un marcatore in `tests/sclang` mostra che `StartUp` gira una volta.
  - `document.setCurrent` e `eval` con l'`envir` del documento.
  - La sessione LSP di Rust con lo sclang vero: `initialize`, hover, e `shutdown` che lascia sclang acceso.
  - I messaggi registrati passano il controllo `tsc`, anche quelli LSP con i tipi di `vscode-languageserver-protocol`.
- **Frontend:**
  - `src/lsp.test.mjs` prova il trasporto con un `__TAURI_INTERNALS__` finto.
  - `rpc.typecheck.ts` aggiunge i nomi nuovi.
  - I test di `region` restano.

## Passi

Lavoro in questa cartella sul branch `feat/lsp`. Ogni passo è un commit, e ogni compilazione la controllo prima con `ps` e `memory_pressure -Q`. La misuro con `/usr/bin/time -l`, e annoto i tempi in memoria.

0. **Branch e piano:** il branch da `main`, con `PLAN-3-1.md`, `PLAN-3-2.md` e `PLAN-3-3.md`, più questo piano come `PLAN-3.md`. `CLAUDE.md` rimanda a `PLAN-3.md`.
1. **Il quark vero:**
   - `git mv quarks/ipc quarks/TauriIPC`, il manifesto, il README, `scripts/quark.mjs` e gli script npm.
   - Rust e i test non passano più il quark con `--include-path`, e i test tengono solo `tests/sclang`.
   - Il rilevamento del quark mancante e il controllo di `protocol`.
   - `npm run quark:install`, poi `cargo test` e `npm run test:bridge` passano.
2. **I moduli:** la divisione di `TauriIPC.sc` e `TauriAPI`, senza file `apis/`. Il comportamento non cambia, e i 24 test del ponte passano uguali.
3. **Documenti e LSP in sclang:** le classi dei documenti, `TauriLSP`, i due file `apis/` e i tipi in `protocol.ts`. I test del ponte passano, compresi quelli nuovi.
4. **La sessione LSP in Rust:** `rpc.notify`, il hub, `lsp.rs` e i comandi, con i test unitari e d'integrazione.
5. **L'editor su monaco-vscode-api:** dipendenze, `monaco.ts`, `CodeEditor.tsx` e Vite, ancora senza language client.
   - Prova: `npm run build`, i colori di oggi, Cmd+Invio e Cmd+. nell'app vera, e il driver della skill.
   - Se la prova fallisce, mi fermo e ne parliamo.
6. **Il language client:** `lsp.ts`, il comando delle lenti, i file in sola lettura e `document.setCurrent`. Il driver risponde ai comandi nuovi, e `lsp.available` vale no nella sua finta app.
7. **Documentazione e PR:**
   - `CLAUDE.md` e `SKILL.md`: il quark, `quark:install`, `lsp.rs` e i numeri dei test.
   - La prova nell'app vera, poi push e PR verso `main`. Prima del merge mi fermo e chiedo conferma.

## Verifica

- `cargo test`, `npm run test:bridge`, `npm test` e `npm run build` passano.
- `node .claude/skills/run-sc-app/driver.mjs smoke` passa i suoi controlli.
- Nell'app vera, con `app.sh` e le schermate della finestra:
  - il completamento dopo `SinOsc.`, l'hover su `SinOsc` e la firma dentro `ar(`
  - le stesse funzioni su una riga con caratteri accentati
  - l'anteprima della definizione di `SinOsc` con F12
  - Cmd+Invio con `-> 3`, Cmd+. e una lente "Evaluate"
  - una ricarica della webview, senza un secondo avvio di `startup.scd` nella post window.
- Con `npm run quark:uninstall` la barra di stato mostra il comando di installazione. Poi `npm run quark:install` rimette tutto a posto.

## File principali

- **Nuovi:**
  - `quarks/TauriIPC/TauriIPC.quark`, `README.md`, `apis/lsp.tauri.scd`, `apis/document.tauri.scd`
  - `quarks/TauriIPC/scide_tauri/TauriAPI.sc`, `TauriObjects.sc`, `TauriLang.sc`, `TauriLSP.sc`, `Document.sc`, `LSPDocument.sc`
  - `scripts/quark.mjs`, `src-tauri/src/lsp.rs`, `src/lsp.ts`, `src/lsp.test.mjs`, `PLAN-3.md`
- **Modificati:**
  - `quarks/TauriIPC/scide_tauri/TauriIPC.sc`, spostato da `quarks/ipc`
  - `src-tauri/src/sclang.rs`, `rpc.rs`, `hub.rs`, `lib.rs`, `bridge_tests.rs`, `src-tauri/tests/sclang/`
  - `src/monaco.ts`, `src/CodeEditor.tsx`, `src/sclang.ts`, `src/protocol.ts`, `src/rpc.typecheck.ts`, `package.json`, `vite.config.ts`
  - `.claude/skills/run-sc-app/driver.mjs`, `SKILL.md`, `CLAUDE.md`
