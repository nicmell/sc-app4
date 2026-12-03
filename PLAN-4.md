# Piano: libreria sclang-rpc, ponte WebSocket e app Tauri leggera (iterazione 4)

## Contesto

L'utente vuole separare la comunicazione RPC con sclang dall'app Tauri. La libreria diventa un pacchetto a parte, con un trasporto astratto. sclang gira come processo a parte, avviato dall'utente. Un esempio Vite diventa l'editor e parla con un ponte ws↔tcp. L'app Tauri si riduce a una finestra che carica l'esempio e a un ponte axum avviato al boot.

L'analisi e le decisioni stanno nel documento [sc-app: libreria RPC separata e app Tauri leggera](https://claude.ai/artifact/HLSLy1MMy9ctjwsJLN7mst). Il 3 dicembre 2026 l'utente ha accettato tutte le proposte:

1. **Connessione TCP:** la apre sclang verso il ponte, come oggi. Il linguaggio non accetta connessioni TCP: ha solo `openUDPPort` e `tryConnectTCP` (misurato).
2. **WebSocket:** porta byte grezzi. La libreria costruisce le trame OSC e legge le righe NDJSON.
3. **Protezione:**
   - ascolto su `127.0.0.1`;
   - token nell'URL del WebSocket;
   - controllo di `Origin`.

   Il token è la terza chiave della configurazione.
4. **Client:** uno alla volta, e il nuovo sostituisce il vecchio. Il WebSocket si apre solo con sclang collegato.
5. **Output:** solo risultati ed errori delle chiamate RPC. Mancano le stampe del C++, l'output prima del ponte e i `postln`.
6. **Language server:** resta, con la sessione LSP portata in TypeScript.
7. **Definizioni:** un file api del quark, `source.read`, accetta solo file `.sc` con un percorso assoluto.
8. **Quark e avvio di sclang:**
   - il quark resta in `quarks/TauriIPC`: l'utente ha cambiato così la proposta;
   - uno script avvia `sclang -i tauri`;
   - il quark si ricollega da solo;
   - SC IDE non è supportato.
9. **Nomi:** il pacchetto si chiama `sclang-rpc`. `TauriIPC`, `/tauri/ipc` e lo spazio `tauri` restano, quindi il protocollo resta il 3.
10. **Repo e test:**
    - npm workspaces;
    - l'app Tauri resta nella radice;
    - i test con sclang passano in TypeScript;
    - in Rust resta solo il test del ponte.

Fanno parte del piano anche due proposte del documento sui canali: togliere il trasporto socket dal quark e non usare più stdin.

## Struttura finale

```
package.json                         utility: workspaces, dev/build/preview dell'esempio, tauri, quark, rimandi ai test
quarks/TauriIPC/                     il quark, dove sta oggi
scripts/quark.mjs                    resta: quark:install e quark:uninstall
packages/sclang-rpc/                 pacchetto "sclang-rpc" (libreria, ponte, script, test)
  package.json                       exports: "." → src/index.ts, "./node" → src/node.ts, "./bridge" → bridge/bridge.ts
  tsconfig.json                      Node + DOM, verbatimModuleSyntax, erasableSyntaxOnly, allowImportingTsExtensions
  README.md                          uso, configurazione, contratto del ponte
  src/
    protocol.ts                      da src/bridge/protocol.ts, più source.read; transport solo "tcp"
    codec.ts                         encodeRequest(token, json), LineDecoder
    client.ts                        SclangClient, RpcError, codici -32010/-32011/-32012
    transport.ts                     interfaccia Transport, websocketTransport(url)
    lsp.ts                           sessione LSP sopra il client (da lsp.rs) e lettore/scrittore (da src/lsp/transport.ts)
    index.ts, node.ts                node.ts aggiunge tcpTransport(socket)
  bridge/bridge.ts, bridge/main.ts   il ponte Node, al posto di bridge.js
  scripts/config.ts                  legge o crea la configurazione
  scripts/sclang.ts                  avvia sclang -i tauri con indirizzo e token nell'ambiente
  test/unit/, test/sclang/           test unitari e test con sclang vero (fixtures da src-tauri/tests/sclang)
  example/                           pacchetto privato "sclang-rpc-example": l'editor in Vite, da src/
src-tauri/                           main.rs, lib.rs, config.rs, bridge.rs
```

- Ogni import relativo ha l'estensione `.ts`, e i tipi si importano con `import type`. Così Node esegue i file senza compilarli, e Vite li legge com'è.
- Il `package.json` della radice resta come utility:
  - `workspaces`: `["packages/sclang-rpc", "packages/sclang-rpc/example"]`;
  - `dev`, `build` e `preview` lanciano i comandi dell'esempio con `-w sclang-rpc-example`, e `tauri` resta;
  - `quark:install` e `quark:uninstall` restano con `scripts/quark.mjs`;
  - `test`, `test:sclang`, `sclang` e `bridge` rimandano al pacchetto. `sclang` e `bridge` passano il file di configurazione dell'app;
  - `overrides` riceve la versione esplicita dell'alias `monaco-editor`;
  - `@tauri-apps/api` esce.
- Le dipendenze dell'editor passano nell'esempio. Le nuove sono:
  - per npm: `ws` 8.23.0, `@types/ws` 8.18.2 e `@types/node` 24.19.4;
  - per Cargo: `axum` 0.8.9 con la feature `ws`.

  Il lockfile si rigenera con la data limite di 7 giorni.

## La libreria

- **`codec.ts`:**
  - la trama di oggi: lunghezza u32 big-endian, poi OSC `/tauri/ipc` con i tipi `,sb`, il token e il JSON come blob;
  - `LineDecoder` ricompone righe UTF-8 da pezzi qualsiasi.
- **`client.ts`:** porta `rpc.rs` e `src/bridge/client.ts`.
  - id in stringhe crescenti;
  - attese con timeout (-32011);
  - il trasporto chiuso fa fallire le richieste in attesa (-32012), e quelle nuove falliscono subito (-32010);
  - le righe non valide si saltano.

  L'interfaccia è `request(method, params?, { timeout })`, con i tipi di `rpc()` di oggi. Poi `notify` e `on(notifica)`.
- **`Transport`:** `send(bytes)`, `onData`, `onClose` e `close`, con più ascoltatori, così i test possono intercettare i dati. `websocketTransport` vale nel browser e in Node 24. `tcpTransport` avvolge un `net.Socket`.
- **`lsp.ts`:** porta `lsp.rs`.
  - `initialize` diventa `lsp.start`, che il quark tiene già in cache, con un timeout di 30 s;
  - `initialized` ed `exit` si scartano;
  - `shutdown` riceve `null`;
  - `$/cancelRequest` toglie la richiesta dall'attesa;
  - ogni altro messaggio parte come notifica `lsp.message`;
  - le risposte da `lsp` ricevono `jsonrpc`;
  - una richiesta senza risposta in 10 s fallisce con -32803;
  - gli id di sole cifre valgono come numeri.

## Il contratto del ponte (Node e Rust)

Il README del pacchetto descrive il contratto. Ogni implementazione lo prova con i suoi test.

- **TCP:** ascolto sull'indirizzo `sclang`. Una sola connessione di sclang alla volta: una nuova chiude la vecchia, e chiude il client con 4001, perché lo stato del client apparteneva alla sessione vecchia.
- **WebSocket:** ascolto su `127.0.0.1:wsPort`.
  - L'upgrade riceve 403 se il token in `?token=` è sbagliato.
  - Riceve 403 anche con un `Origin` non ammesso. Sono ammessi un `Origin` assente, `tauri://localhost`, `http(s)://tauri.localhost`, e `localhost` o `127.0.0.1` su qualunque porta.
- **Un client:** un client nuovo chiude il vecchio con 4002. Senza sclang, il WebSocket si chiude con 4001. Quando sclang si scollega, si chiude con 4001.
- **Byte:** i messaggi binari del WebSocket vanno a sclang così come sono. I byte di sclang vanno al client come messaggi binari.

## Configurazione

- La forma è `{ "sclang": "127.0.0.1:57130", "wsPort": 57131, "token": "<32 hex>" }`.
- Il file manca? `config.rs` e `scripts/config.ts` lo creano con questi valori e con un token casuale.
- L'app usa `~/Library/Application Support/com.nick.sc-app/config.json`. Gli script del pacchetto usano `--config <file>`, oppure `SCLANG_RPC_CONFIG`, e di default `packages/sclang-rpc/.dev.json`, ignorato da git.
- Gli script della radice (`sclang`, `bridge`, `dev`) passano il file dell'app. Così sviluppo in Chrome e app Tauri condividono un file solo.

## Il quark (`quarks/TauriIPC`, resta dov'è)

- **`autoStart`:** legge `TAURI_IPC_HOST` (default `127.0.0.1`), `TAURI_IPC_PORT` e `TAURI_IPC_TOKEN`.
- **Riconnessione:**
  - `startTCP(host, port, token)` registra l'`OSCdef` e avvia una `Routine` su AppClock, che prova `addr.connect` ogni 1 s;
  - quando ci riesce, chiama `start(\tcp)`, che manda `ready`;
  - quando la connessione cade, chiama `TauriObjects.reset` e riprende a provare;
  - `TauriIPC.stop` ferma i tentativi.
- **Trasporto socket:** escono `TAURI_IPC_SOCKET`, `startSocket`, `prConnected`, `prConnect`, `prSend` e il ramo `\socket` di `send`.
- **`apis/source.tauri.scd`:**
  - `read` accetta solo un percorso assoluto (`PathName:isAbsolutePath`) che finisce in `.sc`, altrimenti -32602;
  - un file mancante dà -32002;
  - restituisce `File.readAllString(path)`.
- **README:** il ponte ascolta e sclang si collega. Si avvia con `npm run sclang`.

## L'esempio (`packages/sclang-rpc/example/`)

- **Spostamento:** `git mv` da `src/`, `index.html` e `vite.config.ts`. `tsconfig.json` arriva dalla radice.
- **Lo togliamo:** `bridge/client.ts`.
- **`connection.ts`:** un singleton, fuori da React.
  - Legge `window.__SCLANG_RPC__` (`{ url, token }`, oppure `{ error }`).
  - Apre il WebSocket, crea il client, chiede `hello` e pubblica lo stato. Su una chiusura ritenta ogni 1 s.
  - Stati:
    - `sclang: connecting…`;
    - `sclang <versione> · UDP <langPort>`;
    - `sclang is not connected`, per il codice 4001;
    - `cannot reach the bridge at <url>`;
    - `error: <messaggio>`.
- **Cmd+Invio:** chiama `eval` senza timeout. L'output mostra `-> <ref.string>`, oppure `ERROR: <messaggio>`. `OutputPanel` sostituisce `PostWindow` e ne tiene lo scorrimento.
- **Cmd+.:** chiama `eval` con `thisProcess.stop` e non mostra niente.
- **LSP:**
  - `src/lsp.ts` registra una volta il comando delle lenti;
  - a ogni connessione avvia un `MonacoLanguageClient` con i trasporti della libreria, poi chiama `document.setCurrent`;
  - quando la connessione cade, lo ferma.
- **Definizioni:** `SourceFileSystem` legge con `source.read`, attraverso il client della connessione corrente.
- **`vite.config.ts`:**
  - porta 1420 con `strictPort`;
  - un `transformIndexHtml` scrive `window.__SCLANG_RPC__ ??= …` dalla configurazione. Con `??=` vince quella che inietta Tauri.
  - `reload-once` vale per `editor/services.ts`, `connection.ts` e `lsp.ts`.

## L'app Tauri (`src-tauri/`)

- **`config.rs`:** le tre chiavi, con i test di oggi adattati.
- **`bridge.rs`:** il contratto del ponte con axum 0.8.9.
  - Gira su `tauri::async_runtime`.
  - Due ingressi: TCP per sclang e WebSocket per il client.
  - I test usano un sclang finto in TCP e un client `tokio-tungstenite`, nella stessa versione che usa axum. Provano inoltro, token, `Origin`, 4001, 4002 e il cambio di sclang.
- **`lib.rs`:** nel setup legge la configurazione e avvia il ponte. Poi crea la finestra `main`:
  - con `WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))`;
  - titolo `sc-app`, 1100×750;
  - `initialization_script` con `window.__SCLANG_RPC__`, oppure `{ error }` se la configurazione o la porta falliscono.
- **`tauri.conf.json`:**
  - senza `app.windows`;
  - `devUrl` `http://localhost:1420`;
  - `beforeDevCommand` e `beforeBuildCommand` sui comandi dell'esempio;
  - `frontendDist` `../packages/sclang-rpc/example/dist`.
- **Eliminati:**
  - `commands.rs`, `hub.rs`, `sclang.rs`, `sclang/output.rs`, `rpc.rs`, `lsp.rs` e `sync.rs`, se resta senza uso;
  - `bridge_tests/` e `tests/sclang/`, che vanno nel pacchetto;
  - `tsconfig*.json` della radice.

## Test

- **Unità** (`node --test`):
  - codec, con la trama identica all'esempio della ricerca;
  - client, con i test di `rpc.rs` e di `rpc.test.mjs`;
  - sessione LSP, con i test di `lsp.rs` e di `lsp.test.mjs`;
  - ponte Node, con sclang finto e client WebSocket;
  - configurazione;
  - regioni, nell'esempio;
  - `client.typecheck.ts`, controllato da `tsc`.
- **sclang vero** (`npm run test:sclang`, 4 alla volta):
  - Il banco apre la porta TCP, avvia `sclang -i tauri` con `--include-path` delle fixtures e fa da ponte con `tcpTransport`.
  - Tiene stdin aperto per i comandi fuori banda dei test, cioè `thisProcess.recompile` e `TauriIPC.stop`, e cattura stdout.
  - Registra i messaggi in `test/.protocol-check/<test>.ts`, poi lancia `tsc -p test/tsconfig.protocol.json`.
- **Quali test passano dal Rust:**
  - si portano 29 dei 31 test;
  - i 2 di `process.rs` (quark mancante, stdin e chiusura) non hanno più senso;
  - nuovi: sclang che si collega a un ponte avviato dopo di lui, la riconnessione dopo una caduta, `source.read` e il ponte Node con lo sclang vero.

## Passi

Il lavoro va su un branch nuovo, `feat/sclang-rpc`, con un commit per passo:

- dopo ogni passo passano tutti i test che esistono a quel punto;
- prima di ogni compilazione controllo memoria e processi;
- misuro i tempi e li annoto nella memoria;
- ogni passo che sposta file aggiorna `CLAUDE.md` e `.gitignore` (`.dev.json`, `test/.protocol-check/`).

Dal passo 5 al passo 6 l'app Tauri non parte: l'editor gira in Chrome con il ponte Node.

0. **Branch, piano e prova.**
   - Questo piano diventa `PLAN-4.md`, e `CLAUDE.md` rimanda a lui.
   - Una prova da buttare, fuori dal commit: una build `tauri build --debug` carica una pagina da `tauri://localhost`, che apre `ws://127.0.0.1` verso un server `ws` minimo.
   - Se la webview rifiuta il WebSocket, mi fermo e ne parliamo.
   - Esito del 3 dicembre 2026: la pagina servita come `tauri://localhost` apre il WebSocket e riceve i messaggi. Il server riceve `Origin: tauri://localhost`.
1. **Workspace e libreria.**
   - Workspaces, `packages/sclang-rpc`, `protocol.ts` spostato, codec, client e trasporti, con i test unitari.
   - `RpcFailure` passa nella libreria. I file che generano i test Rust e il frontend di oggi importano i tipi da `sclang-rpc`.
   - Verifica: `npm test`, `tsc -p packages/sclang-rpc`, `npm run build` e `npm run test:bridge`.
2. **Test con sclang in TypeScript.**
   - Il banco e i 29 test portati.
   - Verifica: tutti passano, accanto ai 31 test Rust di oggi, che restano fino al passo 6.
3. **Il quark e gli script.**
   - Nel quark: riconnessione, `source.read` e l'uscita del trasporto socket. Nel pacchetto: `scripts/sclang.ts` e `scripts/config.ts`.
   - `source.read` entra nell'elenco `apis`: lo aggiorno anche nelle attese dei test Rust.
   - Verifica: i test del passo 2, più i nuovi per connessione e `source.read`, e i test Rust di oggi.
4. **Il ponte Node.**
   - `bridge/`, con i test, e `bridge.js` esce dalla radice.
   - Verifica: i test unitari del ponte, e un test con sclang vero attraverso il ponte Node.
5. **L'esempio diventa l'editor.**
   - Due commit: prima editor, connessione, output e definizioni, poi LSP sopra la libreria.
   - Il driver della skill passa a un `WebSocket` finto nella pagina, che decodifica le trame, registra le chiamate e risponde.
   - Verifica:
     - `npm test`, la build dell'esempio e lo smoke test del driver rifatto;
     - in Chrome con `npm run sclang` e `npm run bridge`: Cmd+Invio `-> 3`, hover, F12 e un riavvio di sclang con la riconnessione.
6. **L'app Tauri leggera.**
   - `config.rs`, `bridge.rs` e `lib.rs`, `tauri.conf.json` e le eliminazioni.
   - Verifica: `cargo test`, poi l'app vera con `npm run tauri dev` e `npm run sclang`.
     - La foto della finestra con lo stato collegato e la lente "▶ EVALUATE".
     - Cmd+Invio e hover solo dopo averti chiesto il permesso di prendere il focus.
7. **Documentazione e PR.**
   - Aggiorno `CLAUDE.md`, il README del pacchetto e quello del quark, la skill `run-sc-app` (`app.sh start` avvia anche sclang) e `PLAN-4.md`.
   - Poi push e PR verso `main`. Prima del merge mi fermo e chiedo conferma.

## Verifica finale

- `npm test`, `npm run build`, `npm run test:sclang` e `cargo test`.
- Lo smoke test del driver.
- **In Chrome:** l'esempio con il ponte Node.
  - Un token sbagliato riceve 403.
  - Un `Origin` estraneo riceve 403.
  - sclang fermato dà `sclang is not connected`, e sclang riavviato si ricollega da solo.
- **Nell'app vera:** la finestra carica l'esempio, si collega al ponte axum e valuta codice.

## Stato al 3 dicembre 2026

Tutti i passi sono fatti, con un commit ciascuno sul branch `feat/sclang-rpc`. Il passo 5 ne ha due.

| Passo | Commit |
| --- | --- |
| 0. Piano e prova | cf8c5e8 |
| 1. Workspace e libreria | 6275345 |
| 2. Test con sclang in TypeScript | 8552e8d |
| 3. Il quark e gli script | 99a8517 |
| 4. Il ponte Node | 5ffddee |
| 5. L'esempio diventa l'editor | 530a689, a3da1f9 |
| 6. L'app Tauri leggera | 0a41290 |

### Verifiche

- `npm test` passa 32 test della libreria e 12 dell'esempio, e `npm run test:sclang` passa 34 test con sclang vero.
- `cargo test` passa 9 test: la configurazione e il ponte. Lo smoke test del driver passa 19 controlli.
- In Chrome, con il ponte Node e sclang vero, funzionano Cmd+Invio (`-> 3`), l'hover, F12 e le lenti. Funzionano anche dopo un riavvio di sclang.
- Nell'app vera, la finestra si collega al ponte axum e mostra la lente `▶ EVALUATE`. Quando sclang si ferma, lo stato diventa `sclang is not connected`. Quando sclang riparte, la finestra si ricollega da sola.
- Cmd+Invio e l'hover nell'app vera chiedono il focus della finestra: aspettano il permesso dell'utente.

### Differenze dal piano

- La sessione LSP in TypeScript non tiene le capability del server: le tiene già il quark.
- Il lettore della sessione LSP non si chiude mai. Con un lettore chiuso, il client di linguaggio riparte sulla stessa sessione morta. L'esempio ferma il client quando la connessione cade.
- L'esempio chiede `source.read` solo per i file `.sc`. VS Code chiede anche il documento dell'editor, `/untitled.scd`.
- Il WebSocket finto del driver sostituisce solo `ws://fake`, perché Vite usa un suo WebSocket per gli aggiornamenti.
- `Cargo.lock` tiene i crate di prima e aggiunge solo quelli nuovi. Tutti i nuovi sono usciti prima della data limite. La rigenerazione completa con la data limite fallisce: pin-project-lite ha ritirato (yanked) tutte le versioni fino alla 0.2.18, e la 0.2.19 è del 2 dicembre. Dal 9 dicembre la rigenerazione completa può passare.
- `app.sh start` avvia anche sclang, sotto `script`. `app.sh stop` ferma sclang prima dell'app.

### Problemi aperti

- Con l'output su un file, sclang 3.14.1 è andato in crash due volte su due quando l'app si chiudeva. Il crash è un SIGSEGV in `fillDebugFrame`, mentre sclang costruiva il backtrace di un errore.
- Con un terminale, sclang è sopravvissuto a 5 chiusure dell'app su 5. Con il ponte Node o con un server di prova, è sopravvissuto a 7 cadute della connessione su 7.
- Il meccanismo del crash resta da trovare: sta dentro sclang, non nel quark.

## Fuori dal piano

- Rinominare quark e protocollo.
- Pubblicare il pacchetto su npm.
- Supportare SC IDE.
- Catturare `postln`.
- Più client insieme.
- Avviare sclang dall'app.
