# Piano: l'RPC del quark fuori da `scide_tauri`, senza token (iterazione 6)

## Contesto

Dopo l'iterazione 5 il quark risponde in UDP sulla porta del linguaggio, ma le sue classi stanno in `quarks/TauriIPC/scide_tauri/`. sclang compila quella cartella solo con `-i tauri`, quindi l'RPC esiste solo con il nome di IDE della nostra app.

L'utente vuole l'RPC in ogni sclang con il quark installato: senza IDE, con la SC IDE o con altri editor, anche per chi non usa il nostro frontend. La questione del language server resta fuori: `TauriLSP` resta com'è. `TAURI_IPC_TOKEN` va via.

## Misure (3 dicembre 2026, sclang 3.14.1)

- Con `-i none`, né `Document` né `TauriIPC` esistono. Con `-i scqt` esiste il `Document` della SC IDE (`scide_scqt/ScIDE.sc`), ma `TauriIPC` no.
- Il `Document` della SC IDE ha `findByQUuid`, `allDocuments` e `current`. A differenza del nostro, il suo `findByQUuid` non crea un documento che manca.
- La porta del linguaggio ascolta su tutte le interfacce (`UDP *:57349`). Per un datagramma locale, un `OSCdef` vede il mittente `127.0.0.1`.

## Decisioni

1. **Classi:** `TauriIPC`, `TauriAPI`, `TauriObjects` e `TauriLang` vanno in `quarks/TauriIPC/classes/`, che sclang compila con ogni IDE. In `scide_tauri/` restano `Document`, `LSPDocument` e `TauriLSP`: i documenti dell'editor e il language server.
2. **Niente token:**
   - `TAURI_IPC_TOKEN` sparisce
   - la richiesta diventa `/tauri/ipc ,b json`, quindi il protocollo passa a 5
   - il token del WebSocket resta, nella configurazione e nell'URL, e lo controlla solo il ponte.
3. **Nessun controllo sul mittente:** è una scelta dell'utente. Rischio accettato: una macchina che raggiunge la porta del linguaggio di sclang può eseguire codice con `eval`. Il README del quark lo avverte.
4. **Sempre attivo:** `autoStart`, in `StartUp`, avvia il quark in ogni sclang. `TAURI_IPC_PORT` resta solo per il controllo della porta.
5. **Documenti senza il nostro `Document`:**
   - `TauriObjects.document(uri)` trova un documento. Se la classe manca, risponde -32000 "documents need sclang -i tauri". Se il documento manca, risponde -32002 "<uri>: no such document"
   - `eval` con `document` e `document.setCurrent` passano da lì
   - `roots` elenca `documents` solo se la classe esiste.
6. **Language server senza `-i tauri`:** `apis/lsp.tauri.scd` cerca `\TauriLSP.asClass`. Senza la classe, `available` risponde false, e `start` e `message` rispondono -32000 "the language server needs sclang -i tauri".

## Cosa cambia

### Il quark (`quarks/TauriIPC`)

- **Spostamento:** `git mv` di `scide_tauri/{TauriIPC,TauriAPI,TauriObjects,TauriLang}.sc` in `classes/`.
- **`TauriIPC.sc`:**
  - `autoStart` chiama `start` con `TAURI_IPC_PORT`, se c'è
  - `start(port)` registra l'`OSCdef` senza token: `msg[1]` è il blob JSON
  - via la classvar `token`, e `protocol` passa a 5.
- **`TauriObjects.sc`:** il metodo `document`, `environment` che lo usa, e `rpc_roots` con `\Document.asClass`.
- **`apis/document.tauri.scd` e `apis/lsp.tauri.scd`:** i controlli delle decisioni 5 e 6.
- **`TauriIPC.quark`:** il riassunto dice UDP, e nessun vincolo di IDE.
- **README:** sempre attivo, senza token, l'avvertenza sul mittente, `scide_tauri` solo per documenti e language server.

### La libreria (`packages/sclang-rpc`)

- **`codec.ts`:** `encodeRequest(json)` costruisce `/tauri/ipc ,b json`.
- **`client.ts`:** l'opzione `token` sparisce.
- **`protocol.ts`:** `protocol: 5`.
- **`scripts/sclang.ts`:** senza `TAURI_IPC_TOKEN`.
- **`example/src/connection.ts`:** `new SclangClient(transport)`. Il token resta nell'URL del WebSocket.
- **Driver (`.claude/skills/run-sc-app/driver.mjs`):** il WebSocket finto decodifica la richiesta senza la stringa del token.

### Test

- **Unità:** `fakes.ts` (`decodeRequest` senza token), codec (l'esempio della ricerca senza token), client e sessione LSP senza l'opzione `token`.
- **Banco (`test/sclang/harness.ts`):**
  - `spawnSclang` senza token, e un'opzione `ide`, di default `tauri`
  - con `-i none` sclang legge stdin con readline, quindi `stdin` chiude il codice con un a capo invece del form feed
  - `raw(json)` senza token.
- **Test che cambiano:** il test del token sbagliato in `ipc.test.ts` sparisce, il protocollo diventa 5, e `udp.test.ts` e `bridge.test.ts` perdono il token.
- **Test nuovi, in `ide.test.ts`:**
  - senza IDE (`-i none`): `hello` (con `ide` "none"), `eval`, `lsp.available` false, `document.setCurrent` -32000, `roots` senza `documents`
  - con le classi della SC IDE (`-i scqt`): `hello`, e `document.setCurrent` di un URI sconosciuto risponde -32002 senza toccare il documento corrente della SC IDE.

### Documentazione

- **`PLAN-6.md`:** questo piano, e `CLAUDE.md` rimanda a lui.
- **README del pacchetto:** la richiesta senza token, e il token solo nel WebSocket.
- **`CLAUDE.md`:** dove stanno le classi, al posto di "every sclang class of this app goes under `scide_tauri`".
- **La skill `run-sc-app`:** dove parla del token o di `scide_tauri`.

## Passi

Il lavoro va sul branch `refactor/quark-without-ide`, da `main`.

0. `PLAN-6.md` e il rimando in `CLAUDE.md`. Commit.
1. **Quark, libreria, banco, test, esempio e driver:**
   - il formato della richiesta cambia, quindi vanno insieme
   - verifica: `npm test`, `npm run build`, `npm run test:sclang` con i test nuovi, e lo smoke test.

   Commit.
2. **Documentazione:** i README, `CLAUDE.md`, la skill e `TauriIPC.quark`. Commit.
3. Push e PR. Prima del merge mi fermo e chiedo.

## Verifica finale

- `npm test`, `npm run build`, `npm run test:sclang`, `cargo test` (i ponti non cambiano) e lo smoke test.
- **In Chrome, con il ponte Node e `npm run sclang`:** Cmd+Invio dà `-> 3` e l'hover funziona. Il language server passa ancora da `-i tauri`.
- **Senza IDE:** il test `-i none` prova `hello` ed `eval` su uno sclang senza variabili d'ambiente.

## Stato al 3 dicembre 2026

I passi 0, 1 e 2 sono fatti sul branch `refactor/quark-without-ide`: 2766599, 14019c7, poi un commit per il gancio di `codeDump` e uno per la documentazione.

- `npm test` passa 38 test della libreria e 12 dell'esempio. `npm run test:sclang` passa 37 test con sclang vero, in circa 8 s, compresi i due di `ide.test.ts`.
- Il test senza IDE parte senza `TAURI_IPC_PORT`, e controlla che sclang non abbia la variabile. Node 24 toglie dall'ambiente del figlio una variabile con valore `undefined` (misurato).
- Con `-i none` e con `-i scqt`, sclang compila la libreria delle classi senza errori e senza avvertimenti.
- Aggiunta al piano: il gancio di `codeDump` non fa niente finché nessun client ha mandato una richiesta. Senza quel controllo, ogni valutazione nella SC IDE descriveva il risultato e codificava il JSON, anche senza client. Le altre notifiche partono solo dopo una richiesta.
- `cargo test` passa 10 test, e lo smoke test del driver passa 19 controlli.
- In Chrome, con il ponte Node e `npm run sclang`, Cmd+Invio dà `-> 3` e l'hover funziona.
- Due resti di versioni vecchie sono corretti: `protocol.ts` diceva ancora protocollo 3 nella sua intestazione, e `TauriIPC.quark` parlava ancora di TCP.

## Fuori dal piano

- Il language server fuori da `scide_tauri`, o sul canale del quark LanguageServer.
- Rinominare `TauriIPC`, `/tauri/ipc` e i file `*.tauri.scd`.
- Un controllo sul mittente delle richieste.
