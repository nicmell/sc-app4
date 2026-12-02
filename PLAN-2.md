# Piano: tutti i metodi RPC del ponte, iterazione 2

## Contesto

Oggi Rust riceve dal ponte solo le notifiche, e non manda nessuna richiesta. Questa iterazione porta il protocollo da un capo all'altro: classe sclang, client RPC in Rust, client TypeScript. Ogni metodo ha i suoi test.

Decisioni prese con l'utente:

- Escono dall'iterazione il `Document` del ponte e il quark API, compresi i test delle API personalizzate.
- Si lavora solo sul livello del protocollo, senza interfaccia.
- `protocol.ts` resta scritto a mano. Lo verificano i messaggi registrati dai test.
- Tutto su un branch, `feat/rpc`, con un commit per passo.

## Inventario dei metodi

| Origine | Metodi |
| --- | --- |
| v3, già nella classe | `hello`, `eval`, `inspect`, `perform`, `release`, `roots`, `pin`, `unpin`, `subscribe`, `unsubscribe`, `watchEnvironment`, `classes`, `classInfo` |
| v2, tolti in v3, da rimettere | `methods`, `apis`, `history` |
| v1 | `eval`, `inspect`, `release`, `roots`: già compresi in v3 |

Le notifiche restano le stesse: `ready`, `evalResult`, `changed`, `envChanged`.

## Contratti

### Comando Tauri `rpc`

```rust
#[tauri::command]
async fn rpc(state: State<'_, AppState>, method: String, params: Option<Value>) -> Result<Value, RpcError>
```

- Il comando chiama `Sclang::rpc` dentro `tauri::async_runtime::spawn_blocking`, con un timeout di 30 s.
- `AppState.sclang` diventa `Option<Arc<Sclang>>`.
- `RpcError` è `{ code, message, data? }` ed è serializzabile. In JS diventa il valore con cui `invoke` rifiuta la promessa.

### Frame verso sclang

Ogni richiesta è un frame binario sulla connessione TCP che sclang ha aperto. Il formato è quello della scheda "Tipi e ponte v2":

1. un `u32` big-endian con la lunghezza del pacchetto;
2. l'indirizzo OSC `/tauri/ipc`;
3. il type tag `,sb`;
4. il token come stringa OSC;
5. il JSON della richiesta come blob OSC.

Il JSON è `{"jsonrpc":"2.0","id":"<n>","method":...,"params"?}`. Gli `id` sono stringhe, perché `parseJSON` trasforma comunque i numeri in stringhe.

### Client in Rust (`src-tauri/src/rpc.rs`, nuovo)

- **Stato:**
  - la metà di scrittura della connessione corrente, protetta da un mutex, così i frame non si mescolano;
  - una mappa `id → Sender<Result<Value, RpcError>>` per le richieste in attesa;
  - un contatore per gli id;
  - un posto unico per la risposta con `id: null`. Serve solo al test di `-32700`.
- **Thread del ponte:** `serve_bridge` chiama `connected(&stream)` a ogni connessione. Poi passa ogni riga a `dispatch`:
  - una riga con `id` è una risposta, e va al suo `Sender`;
  - una riga senza `id` è una notifica, e va all'`Hub` come oggi;
  - una risposta senza nessuno che l'aspetta va scartata.

  A EOF il thread chiama `disconnected()`, che fa fallire tutte le richieste in attesa.
- **`request(method, params, timeout)`:** registra la richiesta, scrive il frame e aspetta con `recv_timeout`. Allo scadere toglie la richiesta dalla mappa.
- **Errori decisi da Rust,** nel campo riservato -32000…-32099, con messaggi in italiano come `NOT_RUNNING`:

  | Codice | Quando |
  | --- | --- |
  | -32010 | il ponte non è connesso |
  | -32011 | nessuna risposta entro il timeout |
  | -32012 | la connessione si è chiusa prima della risposta |

- **`Sclang::rpc`:** dopo un errore `-32001` scrive un `0x1b` vuoto su stdin. Senza quel byte, sclang tiene il messaggio del parser nel suo buffer. Il fatto viene dalla ricerca, scheda v2, e il test di `eval` lo verifica.
- **`Sclang::start`:** accetta più cartelle per `--include-path`. I test aggiungono una classe di prova.

### Metodi rimessi in `TauriIPC.sc`

- **`methods`:** restituisce `this.methodNames`, gli stessi nomi di `hello`.
- **`apis`:** restituisce `this.apiPaths`. Senza il quark API vale `[]`.
- **`history`:** come in v2, con `limit?` (100 se manca). Restituisce `{ started: History.started, lines }`:
  - ogni riga è `{ time, who, code }`;
  - la riga più recente viene prima.

`protocol.ts` aggiunge questi tre metodi a `Methods`, più il tipo `HistoryLine`.

### Client TypeScript (`src/sclang.ts`)

- `rpc<M extends MethodName>(method, params?)` restituisce `Promise<Methods[M]["result"]>`.
- Gli errori diventano `RpcError`, con `code`, `message` e `data`. I codici sono quelli di `ErrorCode` più i tre decisi da Rust.

## Test

**1. Unità in Rust, senza sclang (`rpc.rs`).** Un finto sclang su un `TcpListener` locale controlla:

- il frame byte per byte, contro i 76 byte di `roots` con token `9f2c` dati dalla ricerca, e il riempimento del blob per ogni lunghezza modulo 4;
- l'instradamento per `id`, e la conversione di `error` in `RpcError`;
- il passaggio delle notifiche, e lo scarto delle risposte senza nessuno che le aspetta;
- gli errori -32010, -32011 e -32012, e la rimozione dalla mappa allo scadere del timeout.

**2. Integrazione con lo sclang vero (`src-tauri/src/bridge_tests.rs`, `#[ignore]`).**

- Ogni test avvia il suo sclang e usa `Sclang::rpc`.
- Una classe di prova in `src-tauri/tests/sclang/` ha un `printOn` che lancia un errore.

| Metodo | Casi |
| --- | --- |
| `hello` | `protocol` 3, `ide` "tauri", `transport` "tcp", `langPort` e `version` uguali a `ready`, `pid` del processo, `methods` con tutti i metodi `rpc_*` della classe, `apis` vuoto |
| `methods` / `apis` | uguali a `hello.methods` e `[]` |
| `eval` | risultato senza handle; `post` true e false; `path` impostato durante la valutazione e ripristinato dopo; ambiente per documento; `changed` per variabili nuove, sostituite e tolte; `preProcessor`; UTF-8; `-32001` con il messaggio del parser nella post; `-32000` con `data.class`; `code` mancante dà `-32602` |
| `inspect` | Array con `offset` e `limit`; Dictionary con le chiavi in ordine; Set; oggetto con variabili d'istanza; `EnvironmentRedirect`; `extra` di `Function` e `SynthDef`; descrittore che lancia un errore; `printOn` che lancia un errore; 3000 figli, circa 290 KB; handle sconosciuto `-32002`; target non valido `-32602` |
| `perform` | target `handle`, `env`, `env` con `document`, `interp`, `pin`, `class`; tutti i tag (`nil`, `bool`, `int`, `float`, `str`, `sym`, `array`, `ref`); `kwargs`; stesso oggetto, stesso handle; selettore sconosciuto `-32000`; tag sbagliato o doppio `-32602`; variabile sconosciuta `-32002` |
| `release` | lista di handle, `all`, handle rilasciato `-32002`, nuovo handle per lo stesso oggetto, parametri mancanti `-32602` |
| `roots` | i 10 nomi, ognuno con un handle |
| `pin` / `unpin` | il pin resta sull'oggetto quando la variabile viene riassegnata, `removed` true e false, pin sconosciuto `-32002` |
| `subscribe` / `unsubscribe` | `changed` quando il valore cambia e quando il nome viene riassegnato; dopo `unsubscribe` nessuna notifica; id sconosciuto dà `removed` false |
| `watchEnvironment` | `envChanged` con valore, e con `null` per una variabile tolta; disattivato non manda più nulla; l'ambiente torna quello di prima |
| `classes` | contiene `Object` e `TauriIPC`, nessuna metaclasse |
| `classInfo` | `SinOsc`: superclasse, file, `ar` con `freq` di default `440.0`; classe sconosciuta `-32602` |
| `history` | `History.keepsLog = false` e righe aggiunte con `History.enter`, per non scrivere file in `HistoryLogs`; ordine dalla più recente; `limit` |
| protocollo | `-32700` (risposta con `id: null`), `-32600`, `-32601`; un token sbagliato non riceve risposta, quindi `-32011` |
| trasporto | ricompilazione con una richiesta in attesa: `-32012`, poi `-32010` finché non torna `ready`, poi le richieste funzionano e gli handle vecchi danno `-32002`; 10 richieste concorrenti; timeout di 0,5 s su un ciclo di 2 s, poi la richiesta seguente risponde |

**3. TypeScript.**

- `src/rpc.test.mjs`, con `node --test`, controlla il client con un `invoke` finto.
- I test d'integrazione scrivono ogni scambio in `src-tauri/target/protocol-check/<test>.ts`, con `satisfies` sul tipo del metodo. Lo stesso vale per notifiche ed errori di Rust.
- `tsconfig.protocol.json` controlla quei file contro `protocol.ts`. È il `deno check` della ricerca.
- **`npm run test:bridge`** fa tre cose in ordine:
  1. svuota `protocol-check`;
  2. lancia `cargo test -- --ignored --test-threads=4`;
  3. lancia `tsc -p tsconfig.protocol.json`.

## Passi

Un commit per passo su `feat/rpc`. Prima di ogni compilazione controllo `ps` e `memory_pressure`. Ogni compilazione la misuro con `/usr/bin/time -l` e annoto i numeri in memoria. Con i dati di memoria degli sclang in parallelo correggo `--test-threads`.

0. `PLAN-2.md`: questo piano, nello stile di `PLAN.md`.
1. Il client RPC in Rust:
   - `rpc.rs`, il collegamento in `serve_bridge` e `Sclang::rpc`, con il byte `0x1b` dopo `-32001`;
   - `Sclang::start` con più include path;
   - il comando `rpc` e i test unitari.
2. I test d'integrazione:
   - la base dei test e la registrazione degli scambi;
   - la classe di prova;
   - i test dei 13 metodi v3, del protocollo e del trasporto;
   - `tsconfig.protocol.json` e `npm run test:bridge`.
3. `methods`, `apis` e `history` in `TauriIPC.sc` e in `protocol.ts`, con i loro test.
4. Il client TypeScript: `rpc()`, `RpcError` e `rpc.test.mjs`.
5. Documentazione:
   - `CLAUDE.md` e `SKILL.md` aggiungono `npm run test:bridge`;
   - push e PR verso `main`. Prima del merge mi fermo e chiedo conferma.

## Verifica

- `cargo test` passa i test unitari, quelli vecchi e i nuovi di `rpc.rs`.
- `npm run test:bridge` passa tutti i test d'integrazione, e `tsc` accetta tutti i messaggi registrati.
- `npm test` passa i test di `region` e di `rpc`. `npm run build` riesce.
- `node .claude/skills/run-sc-app/driver.mjs smoke` passa ancora 17 controlli su 17.
- Un giro di `app.sh` sull'app vera: avvio, `-> 3` con Cmd+Invio, chiusura.

## File principali

- **Nuovi:**
  - `src-tauri/src/rpc.rs` e `src-tauri/src/bridge_tests.rs`
  - `src-tauri/tests/sclang/BrokenPrint.sc`
  - `src/rpc.test.mjs`, `tsconfig.protocol.json` e `PLAN-2.md`
- **Modificati:**
  - `src-tauri/src/sclang.rs` e `src-tauri/src/lib.rs`
  - `quarks/ipc/scide_tauri/TauriIPC.sc`
  - `src/protocol.ts`, `src/sclang.ts` e `package.json`
  - `CLAUDE.md` e `.claude/skills/run-sc-app/SKILL.md`
