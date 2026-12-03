# Piano: RPC su UDP verso la porta di sclang (iterazione 5)

## Contesto

Nell'iterazione 4 (PR #7, unita come 0da17df) sclang apre una connessione TCP verso il ponte. Ne sono venuti tre problemi:

- **Rumore:** ogni tentativo fallito stampa `NetAddr-Connect failed with exception…`, un `printf` del C++ di sclang (`OSCData.cpp:415`) che il quark non può zittire.
- **Codice:** il ciclo dei tentativi, il battito e la riconnessione nel quark, e nei ponti lo stato della connessione di sclang con il codice 4001.
- **Crash:** due volte sclang è andato in crash (SIGSEGV in `fillDebugFrame`) quando l'app si chiudeva, sul percorso che si accorge della caduta.

L'utente ha proposto un'altra strada: le richieste vanno in UDP alla porta del linguaggio di sclang, il ponte diventa ws↔udp, e non ci sono né handshake né battito. Le interfacce restano quelle di oggi: lo stesso editor sul web e in Tauri, con il language server in entrambi.

Le misure sotto vengono dal 3 dicembre 2026. Dopo la bozza, l'utente ha scelto le parti dei messaggi LSP, al posto di un indirizzo OSC nuovo per i frammenti. Ha accettato anche le altre proposte.

## Misure (3 dicembre 2026, macOS, sclang 3.14.1)

- **UDP verso una porta chiusa:** un `sendMsg` di sclang non stampa niente. Un `connect` TCP alla stessa porta stampa la riga.
- **Dimensione di un datagramma:**
  - con il buffer di invio di default, macOS rifiuta i datagrammi oltre 9.216 byte (`net.inet.udp.maxdgram`), e Node riceve `EMSGSIZE`
  - con `sendBufferSize: 65536`, Node manda a sclang un datagramma di 65.416 byte, e uno di 65.516 fallisce, perché il limite di IPv4 è 65.507
  - sclang riceve fino a 65.536 byte (`kTextBufSize` in `SC_ComPort.h`), ha buffer di 4 MB e manda datagrammi fino a 65.500 byte.
- **Messaggi di oggi:**
  - il completamento dopo `SinOsc.` è di 67.473 byte, quindi non sta in un datagramma
  - il LanguageServer quark riceve le modifiche in modo incrementale (`change: 2` in `TextDocumentProvider.sc`). Quindi `didChange` porta solo il testo cambiato, e solo `didOpen` porta il documento intero
  - come risposta di `source.read`, 866 file di classe su 867 stanno in un datagramma. Il conto comprende la libreria, i quark e le estensioni installati. Il file più grande della libreria, `SequenceableCollection.sc`, dà 53.944 byte. Solo `SVGFile.sc` del quark wslib supera il limite, con 71.439 byte
  - le descrizioni degli oggetti sono tagliate a 200 caratteri, e i figli arrivano in pagine da 100.
- **sclang spento:** un socket UDP "connesso" a una porta chiusa riceve `ECONNREFUSED` circa 2 ms dopo l'invio.
- **Porta di sclang:** sclang prende 57120, o la prima libera dopo (il ciclo su `inPortNum + offset` in `SC_ComPort.cpp`). Il socket ascolta su tutte le interfacce, perché l'endpoint non ha un indirizzo.
- **Raffica verso un ricevitore occupato (passo 0):** 20 datagrammi da 60.000 byte in fila.
  - verso sclang occupato in un ciclo di 2 s: arrivano tutti e 20, grazie al buffer di ricezione di 4 MB
  - verso Node occupato per 2 s, con il buffer di ricezione di default (786.896 byte): ne arrivano 13
  - verso Node con un buffer di ricezione di 4 MB: arrivano tutti e 20.

## Decisioni

1. **Trasporto:**
   - le richieste vanno in UDP alla porta del linguaggio di sclang
   - sclang risponde all'indirizzo da cui arriva ogni richiesta, anche quando la risposta arriva più tardi, come per `lsp.start`.
2. **Formato:**
   - una richiesta resta il messaggio OSC `/tauri/ipc ,sb token json`
   - una risposta o una notifica è un datagramma con una riga JSON, che finisce con l'a capo
   - così `LineDecoder`, `encodeRequest` e il percorso WebSocket restano come sono. È una semplificazione rispetto alla bozza, che toglieva l'a capo.
3. **Ponte ws↔udp:**
   - per ogni client WebSocket, un socket UDP su `127.0.0.1`, connesso all'indirizzo di sclang. Il socket ha un buffer di invio di 64 KB e uno di ricezione di 4 MB, come sclang
   - ogni messaggio binario del client diventa un datagramma, e ogni datagramma di sclang diventa un messaggio binario
   - restano il token nell'URL, il controllo di `Origin`, le risposte 403 e 426, e un client alla volta con 4002
   - spariscono l'ascolto TCP per sclang, lo stato della sua connessione e il codice 4001.
4. **Messaggi grandi:**
   - solo i messaggi LSP superano un datagramma: il completamento (67.473 byte dopo `SinOsc.`), e `didOpen` di un documento lungo
   - la notifica `lsp` e la richiesta `lsp.message` ricevono un campo facoltativo `more: true`
   - chi manda taglia un messaggio LSP lungo in parti di al massimo 30.000 byte, su caratteri UTF-8 interi. Chi riceve unisce le parti fino a una senza `more`
   - ogni altra risposta oltre 65.507 byte diventa l'errore -32004 "response too large: N bytes". Oggi capita solo con `source.read` di `SVGFile.sc` di wslib.
5. **Notifiche:**
   - vanno all'indirizzo dell'ultima richiesta con il token giusto: `lsp`, `changed`, `envChanged` ed `evalResult`
   - `ready` sparisce
   - un editor alla volta.
6. **Nessun handshake e nessun battito:**
   - il quark non si collega, non ritenta e non scrive più la riga vuota
   - una richiesta fallisce con -32011 dopo il suo timeout: 30 s, anche per `eval`, e 2 s per `hello`
   - con `ECONNREFUSED` sul socket UDP, il ponte manda al client la notifica `unreachable`. Il client fa fallire subito le richieste in attesa con -32010
   - lo stato torna pronto alla prossima richiesta che riesce, senza tentativi automatici.
7. **Riavvio di sclang:**
   - `hello` rilascia gli handle degli oggetti
   - `lsp.message` con il language server spento fallisce con -32003. L'errore torna al client con `id: null`, perché `lsp.message` parte come notifica
   - la sessione LSP lo segnala, e l'esempio avvia un client di linguaggio nuovo.
8. **Token:** resta obbligatorio, perché la porta UDP di sclang ascolta su tutte le interfacce.
9. **Porta:**
   - la chiave `sclang` della configurazione diventa l'indirizzo UDP di sclang, default `127.0.0.1:57120`
   - al caricamento, il valore vecchio esatto `127.0.0.1:57130` diventa il default nuovo
   - `npm run sclang` passa `-u <porta>`, `TAURI_IPC_PORT` e `TAURI_IPC_TOKEN`. `TAURI_IPC_HOST` sparisce
   - all'avvio il quark confronta `NetAddr.langPort` con `TAURI_IPC_PORT`, e stampa un errore se sono diversi.
10. **Protocollo 4:** `protocol: 4`, `transport: "udp"`. `TauriIPC`, `/tauri/ipc` e lo spazio `tauri` restano.

## Cosa cambia

### Il quark (`quarks/TauriIPC`)

- **`TauriIPC.sc`:**
  - `autoStart` legge `TAURI_IPC_TOKEN` e `TAURI_IPC_PORT`, registra l'`OSCdef` di `/tauri/ipc` con l'argomento `addr`, installa `dumpFunc`, chiama `TauriAPI.load` e controlla la porta
  - `ipc(json, from)` ricorda `from` come ultimo indirizzo, e lo passa a `TauriAPI.call`
  - `send(message, to)` scrive la riga con `to.sendRaw`. Senza `to`, usa l'ultimo indirizzo. Una risposta oltre 65.507 byte diventa l'errore -32004
  - `fail(id, error, to)` risponde allo stesso indirizzo
  - spariscono `startTCP`, `prConnect`, `prTryConnect`, `prDisconnected`, il battito, `prWrite`, `transport`, `connector`, `heartbeat` e la notifica `ready`
  - `stop` toglie l'`OSCdef` e `dumpFunc`, e rilascia gli handle
  - `rpc_hello` chiama `TauriObjects.reset` prima di rispondere.
- **`TauriAPI.call(id, method, params, from)`:** la funzione `reply` e `fail` scrivono a `from`. Il `defer` resta.
- **`TauriLSP.sc`:**
  - `TauriLSPSocket` unisce i pezzi del LanguageServer quark come oggi. Poi manda il messaggio in parti di al massimo 30.000 byte, con `more: true` su tutte tranne l'ultima
  - un byte di continuazione UTF-8 (`10xxxxxx`) non apre mai una parte
  - `receive` con il language server spento lancia -32003.
- **`apis/lsp.tauri.scd`:** `message` unisce le parti fino a una senza `more`, poi chiama `TauriLSP.receive`.
- **README:** niente connessione. Il quark risponde all'indirizzo di ogni richiesta, e non stampa niente quando l'app manca.

### La libreria (`packages/sclang-rpc`)

- **`codec.ts` e `transport.ts`:** restano, tranne `CLOSE_SCLANG_GONE`, che sparisce alla fine.
- **`client.ts`:**
  - la notifica `unreachable` fa fallire le richieste in attesa con `NOT_CONNECTED` e il messaggio del ponte
  - `onStray` resta, e la sessione LSP lo usa per l'errore -32003.
- **`node.ts`:** `udpTransport(socket)` avvolge un socket `dgram` connesso a sclang. Chi crea il socket gli dà i buffer del ponte. Su `ECONNREFUSED`, consegna la riga della notifica `unreachable`, come il ponte. `tcpTransport` sparisce al passo 2.
- **`lsp.ts`:**
  - `forward` taglia i messaggi oltre 30.000 byte in parti con `more`
  - `fromServer` unisce le parti
  - un evento `onLost` scatta con l'errore -32003.
- **`protocol.ts`:** `Info` con `protocol: 4` e `transport: "udp"`, `more?` nei parametri di `lsp` e `lsp.message`, la notifica `unreachable`, via `ready`. `ErrorCode` aggiunge -32003 e -32004.
- **`scripts/config.ts`:** default `127.0.0.1:57120`, e la sostituzione del valore vecchio.
- **`scripts/sclang.ts`:** `-u <porta>`, `TAURI_IPC_PORT` e `TAURI_IPC_TOKEN`.
- **`bridge/bridge.ts`:** WebSocket come oggi. Al posto dell'ascolto TCP, un socket `dgram` per client con `sendBufferSize: 65536` e `recvBufferSize` di 4 MB. Gli eventi `sclang-connected` e `sclang-disconnected` lasciano il posto a `unreachable`.

### L'esempio e il driver

- **`example/src/connection.ts`:**
  - all'apertura del WebSocket chiede `hello` con il timeout di 2 s
  - se risponde, lo stato diventa pronto, e `onClient` avvia il client di linguaggio
  - con `unreachable` o con il timeout, lo stato diventa `sclang is not connected`
  - la prossima richiesta che riesce, come una valutazione, richiede `hello`
  - il ciclo di riconnessione del WebSocket resta, per il ponte che manca e per 4002. I testi della barra di stato restano.
- **`example/src/lsp.ts`:** su `onLost` ferma il client di linguaggio e ne avvia uno nuovo.
- **`.claude/skills/run-sc-app/driver.mjs`:** il WebSocket finto risponde come oggi, con righe. Il comando `close 4001` lascia il posto a `unreachable`, e lo smoke test controlla lo stato dopo `unreachable`.

### L'app Tauri (`src-tauri`)

- **`bridge.rs`:**
  - `tokio::net::UdpSocket` per client, creato con `socket2` per i buffer di 64 KB e di 4 MB
  - `socket2` 0.6.5 è già nel lockfile, pubblicato il 13 luglio 2026, quindi entra come dipendenza diretta senza crate nuovi
  - spariscono `Connections.sclang`, `serve_sclang` e `accept_sclang`
  - la parte WebSocket (`upgrade`, `same_token`, `origin_allowed`, 4002) resta.
- **`config.rs`:** default `127.0.0.1:57120`, e la sostituzione del valore vecchio.

## Test

- **Unità:**
  - client con `unreachable`
  - sessione LSP con le parti nei due sensi, un carattere UTF-8 sul confine, e `onLost`
  - `udpTransport` con `ECONNREFUSED`
  - il ponte Node con un sclang finto in UDP: inoltro, un datagramma di 65.000 byte, `unreachable`, token, `Origin`, 403, 426 e 4002
  - la configurazione con il valore vecchio.
- **Con sclang vero:**
  - `harness.ts` avvia sclang con `-u` su una porta libera (`freeUdpPort`) e parla con `udpTransport`, senza server TCP
  - `Session.start` chiede `hello` ogni 500 ms finché sclang risponde, al posto di aspettare `ready`
  - spariscono `dropConnection`, `disconnected` e `listenAfter`
  - i test di oggi passano. `ipc.test.ts` passa a protocollo 4 e `udp`, e il test sulle disconnessioni diventa un test su `TauriIPC.stop` e sulla ricompilazione
  - `connection.test.ts` lascia il posto a nuovi test:
    - una richiesta fallisce subito con sclang spento
    - sclang risponde all'indirizzo di ogni richiesta, con due socket
    - le notifiche vanno all'ultimo indirizzo
    - `hello` rilascia gli handle
    - il quark segnala una porta diversa da `TAURI_IPC_PORT`
  - in `lsp.test.ts`: il completamento dopo `SinOsc.` arriva in parti. Il documento di oltre 200.000 caratteri prova già `didOpen` in parti
  - `source.read` di un file `.sc` temporaneo di 70 KB risponde con -32004
  - `bridge.test.ts` fa passare un client WebSocket dal ponte Node a sclang vero in UDP.
- **Rust:** `cargo test`, con i test di oggi portati a un sclang finto in UDP.

## Passi

Il lavoro va sul branch `feat/udp-transport`, già creato da `main`, con un commit per passo. Dopo ogni passo passano tutti i test che esistono a quel punto. Prima di ogni compilazione controllo memoria e processi, e annoto i tempi nella memoria. Dal passo 2 al passo 4 l'app Tauri non raggiunge sclang.

0. **Piano e prova:**
   - `PLAN-5.md` perde "bozza", con le decisioni chiuse come qui, e `CLAUDE.md` rimanda a lui
   - una prova da buttare manda 20 datagrammi da 60.000 byte in fila. Prima li manda a sclang occupato in un ciclo di 2 s, poi a Node occupato
   - esito: con il buffer di ricezione di default, Node ne perde 7. Con 4 MB arrivano tutti, quindi i ponti e il banco usano 4 MB.
1. **Libreria, aggiunte compatibili:** `udpTransport`, `unreachable` nel client, le parti e `onLost` nella sessione LSP, e i tipi nuovi accanto a quelli vecchi. Con i test unitari.
2. **Quark, banco, ponte Node e script in UDP:**
   - il formato in rete cambia, quindi vanno insieme
   - via `tcpTransport` e `ready`, protocollo 4
   - verifica: `npm test`, `npm run test:sclang`, e il ponte Node con sclang vero.
3. **Esempio e driver:**
   - stato, riavvio del client di linguaggio, WebSocket finto e smoke test
   - poi Chrome con sclang vero: Cmd+Invio, hover, F12, sclang fermato e riavviato.
4. **App Tauri:**
   - `bridge.rs`, `config.rs` e `socket2`, con `cargo test`
   - poi l'app vera, con le foto della finestra senza prendere il focus.
5. **Documentazione e PR:**
   - il contratto nel README del pacchetto, il README del quark, `CLAUDE.md`, la skill e lo stato in `PLAN-5.md`
   - push e PR. Prima del merge mi fermo e chiedo.

## Verifica finale

- `npm test`, `npm run build`, `npm run test:sclang`, `cargo test` e lo smoke test.
- **In Chrome, con il ponte Node:**
  - Cmd+Invio, hover, F12 e lenti
  - con sclang fermo, una valutazione fallisce subito con `sclang is not connected`
  - con sclang riavviato, la valutazione dopo riesce e il language server torna.
- **Nell'app vera:**
  - lo stesso comportamento
  - nessuna riga `Connection refused` nell'output di sclang
  - all'uscita dell'app, sclang resta acceso senza stampare niente.

## Stato al 3 dicembre 2026

Tutti i passi sono fatti, con un commit ciascuno sul branch `feat/udp-transport`.

| Passo | Commit |
| --- | --- |
| 0. Piano e prova | 75d2d01 |
| 1. Libreria, aggiunte compatibili | 1dece9c |
| 2. Quark, banco, ponte Node e script in UDP | f362825 |
| 3. Esempio e driver | 2102953 |
| 4. App Tauri | c72a3d7 |

### Verifiche

- `npm test` passa 38 test della libreria e 12 dell'esempio. `npm run test:sclang` passa 37 test con sclang vero, in circa 8 s.
- `cargo test` passa 10 test, e lo smoke test del driver passa 19 controlli.
- **In Chrome, con il ponte Node e sclang vero:**
  - Cmd+Invio, hover e F12 funzionano
  - con sclang fermo, una valutazione fallisce subito con `no sclang listens at 127.0.0.1:57120`, e lo stato diventa `sclang is not connected`
  - dopo un riavvio, la valutazione seguente riporta lo stato e il language server
  - dopo un riavvio senza richieste in mezzo, l'hover torna grazie a `onLost`
  - l'output di sclang non ha più righe `Connection refused`, `Broken pipe` o `ERROR`.
- **Nell'app vera:**
  - la finestra si collega al ponte axum in UDP, con lo stato `sclang 3.14.1 · UDP 57120`, e il language server parte
  - all'uscita dell'app, sclang resta acceso e non stampa niente
  - la finestra stava dietro un'altra app, e WebKit non l'ha dipinta. Le foto mostrano quindi l'editor vuoto
  - Cmd+Invio, l'hover e una foto con l'editor dipinto chiedono il focus della finestra, e aspettano il permesso dell'utente.

### Differenze dal piano

- `encodeRequest` perde la lunghezza u32 di TCP, perché in UDP un datagramma è un messaggio OSC intero. Il decodificatore finto del driver cambia con lui.
- `parseJSON` di sclang dà il `true` di JSON come la stringa `"true"`. Per questo `lsp.message` legge `more` come stringa. Il test con il documento di 200.000 caratteri ha mostrato il problema.
- Una pagina di `inspect` da 3.000 figli (258.037 byte) non sta in un datagramma, e risponde -32004. Il test chiede ora una pagina da 500. La bozza diceva che solo `source.read` superava il limite.

### Problemi aperti

- Durante il debug del passo 2, uno sclang di prova è andato in crash con un `fatalerror` nel garbage collector (`PyrGC::ScanOneObj`). Il crash è avvenuto mentre sclang eseguiva un messaggio OSC arrivato in UDP.
- Il crash non è tornato in 3 giri completi dei test, cioè 111 test. Non è tornato neanche in 5 giri del test di ricompilazione, né in 4 giri con le parti mandate come messaggi interi.

## Fuori dal piano

Aprire file in Tauri, più editor insieme, catturare `postln`, supportare SC IDE e modificare sclang.
