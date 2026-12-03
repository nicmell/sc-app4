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
4. **Il nome RPC:** vedi "Passo 4: il quark si chiama RPC". Due commit sulla PR #10, poi mi fermo prima del merge.

## Verifica finale

- `npm test`, `npm run build`, `npm run test:sclang`, `cargo test` (i ponti non cambiano) e lo smoke test.
- **In Chrome, con il ponte Node e `npm run sclang`:** Cmd+Invio dà `-> 3` e l'hover funziona. Il language server passa ancora da `-i tauri`.
- **Senza IDE:** il test `-i none` prova `hello` ed `eval` su uno sclang senza variabili d'ambiente.

## Stato al 3 dicembre 2026

I passi da 0 a 4 sono fatti sul branch `refactor/quark-without-ide`: 2766599, 14019c7, 964b600 per il gancio di `codeDump`, 3d0f39d per la documentazione, poi i due commit del passo 4.

- `npm test` passa 38 test della libreria e 12 dell'esempio. `npm run test:sclang` passa 37 test con sclang vero, in circa 8 s, compresi i due di `ide.test.ts`.
- Il test senza IDE parte senza `TAURI_IPC_PORT`, e controlla che sclang non abbia la variabile. Node 24 toglie dall'ambiente del figlio una variabile con valore `undefined` (misurato).
- Con `-i none` e con `-i scqt`, sclang compila la libreria delle classi senza errori e senza avvertimenti.
- Aggiunta al piano: il gancio di `codeDump` non fa niente finché nessun client ha mandato una richiesta. Senza quel controllo, ogni valutazione nella SC IDE descriveva il risultato e codificava il JSON, anche senza client. Le altre notifiche partono solo dopo una richiesta.
- **Passo 4, il nome RPC:**
  - su questa macchina, `npm run quark:uninstall` ha tolto il link di `quarks/TauriIPC` prima dello spostamento, e `npm run quark:install` ha collegato `quarks/RPC`
  - con `-i rpc`, `-i none` e `-i scqt` sclang compila la libreria senza errori e senza avvertimenti. `LSP` e `LSPSocket` esistono solo con `-i rpc`, e `Document` esiste con `-i rpc` e con `-i scqt`
  - `npm test` passa 38 e 12 test, `npm run test:sclang` 37 test in 8,8 s, `cargo test` 10 test, e lo smoke test 19 controlli
  - in Chrome, con il ponte Node e `sclang -i rpc`, Cmd+Invio dà `-> 3` e l'hover funziona
  - `git grep -i tauri -- quarks` non trova niente. Fuori dai piani vecchi, i nomi vecchi restano solo nella nota di `CLAUDE.md` sul documento di ricerca
- `cargo test` passa 10 test, e lo smoke test del driver passa 19 controlli.
- In Chrome, con il ponte Node e `npm run sclang`, Cmd+Invio dà `-> 3` e l'hover funziona.
- Due resti di versioni vecchie sono corretti: `protocol.ts` diceva ancora protocollo 3 nella sua intestazione, e `TauriIPC.quark` parlava ancora di TCP.

## Passo 4: il quark si chiama RPC

Dopo l'apertura della PR #10, e prima del merge, l'utente ha chiesto di chiamare il quark RPC. Ha chiesto anche di togliere ogni menzione di Tauri dai file del quark, compresi quelli della cartella dell'IDE.

### Decisioni del passo 4

1. **Quark:** `quarks/TauriIPC` diventa `quarks/RPC`, e `TauriIPC.quark` diventa `RPC.quark`, con il nome "RPC".
2. **Classi con nomi nudi:** è una scelta dell'utente, dopo l'avvertenza sul quark API.
   - `TauriIPC` diventa `RPC`, `TauriIPCError` diventa `RPCError`, `TauriAPI` diventa `API`, `TauriObjects` diventa `Objects` e `TauriLang` diventa `Lang`.
   - `TauriLSP` diventa `LSP`, e `TauriLSPSocket` diventa `LSPSocket`.
   - La classe dei test `TauriTestStartUp` diventa `TestStartUp`.
   - Misurato: nessuno di questi nomi esiste nella libreria delle classi, nei quark scaricati o in `Extensions`.
   - Rischio accettato: il quark API della directory (crucialfelix/API) definisce anche lui una classe `API`. Con i due quark installati, sclang ferma la compilazione della libreria con "duplicate Class found: 'API'", anche nella SC IDE. Su questa macchina il quark API non è installato. Il README del quark avverte di non installarli insieme.
3. **Nome dell'IDE:** `-i tauri` diventa `-i rpc`, e la cartella `scide_tauri` diventa `scide_rpc`. `hello` risponde con `ide` "rpc", e i messaggi d'errore dicono "needs sclang -i rpc".
4. **Indirizzo OSC:** `/tauri/ipc` diventa `/rpc`. Il protocollo resta 5, perché il 5 non è mai arrivato su `main`.
5. **Metodi:** i file `apis/*.tauri.scd` diventano `apis/*.rpc.scd`. Lo spazio interno dei metodi senza prefisso passa da `tauri` a `rpc`. Per il client i metodi restano `hello`, `eval` e gli altri.
6. **Variabile:** `TAURI_IPC_PORT` diventa `SCLANG_RPC_PORT`, con lo stesso prefisso di `SCLANG_RPC_CONFIG` degli script.
7. **Altri nomi:** la chiave dell'`OSCdef` diventa `\rpc`, i nomi degli `SkipJack` cominciano con "rpc", e i messaggi cominciano con "RPC:" o "API:". Il file di test `ipc.test.ts` diventa `rpc.test.ts`.
8. **Restano con Tauri:** l'app (`src-tauri`, `npm run tauri dev`, l'origine `tauri://localhost` del ponte e i pacchetti `@tauri-apps`) e i piani vecchi. Il documento di ricerca resta con i nomi vecchi, e `CLAUDE.md` lo dice dove lo cita.

### Cosa cambia nel passo 4

- **Quark:** `git mv` della cartella del quark, di `scide_tauri` e dei file, poi i nomi nel codice, nei commenti e nei messaggi. Il README aggiunge l'avvertenza sul quark API.
- **Libreria:** l'indirizzo in `codec.ts`, l'intestazione di `protocol.ts`, la descrizione in `package.json`, e `scripts/sclang.ts` con `-i rpc` e `SCLANG_RPC_PORT`.
- **Test:**
  - `fakes.ts` e i byte attesi di `codec.test.ts`: la richiesta di esempio passa da 64 a 60 byte
  - il banco, con l'IDE `rpc` di default e `SCLANG_RPC_PORT`
  - i test che nominano le classi, i messaggi d'errore o l'IDE
- **Script e skill:** `scripts/quark.mjs` con il nome nuovo, la cartella nuova e `-i rpc`. `app.sh` e `driver.mjs` passano a `-i rpc` e a `ide` "rpc", e `SKILL.md` li segue.
- **Documentazione:** i due README, `CLAUDE.md`, `SKILL.md` e lo stato di questo piano.

### Ordine del passo 4

1. Con lo script di oggi, `npm run quark:uninstall` toglie il link di `quarks/TauriIPC` da `sclang_conf.yaml`. Lo faccio prima dello spostamento, finché la cartella esiste.
2. Lo spostamento e i nomi nuovi. Poi `npm run quark:install` collega `quarks/RPC`. Lo script conosce solo il nome nuovo.
3. **Verifica:**
   - `npm test`, `npm run build`, `npm run test:sclang`, `cargo test` e lo smoke test
   - in Chrome, con il ponte Node e `npm run sclang`, Cmd+Invio dà `-> 3` e l'hover funziona
   - `git grep -i tauri -- quarks` non trova niente, e fuori dai piani vecchi nessun file nomina più le classi, l'indirizzo o la variabile di prima
4. Due commit sulla PR #10: i nomi, poi la documentazione. Aggiorno anche la descrizione della PR, poi mi fermo prima del merge.

## Fuori dal piano

- Il language server fuori da `scide_rpc`, o sul canale del quark LanguageServer.
- Un controllo sul mittente delle richieste.
