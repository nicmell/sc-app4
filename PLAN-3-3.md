# Piano: le funzioni del language server nell'editor, iterazione 3

## Contesto

L'obiettivo è portare nell'editor le funzioni del quark [LanguageServer](https://github.com/scztt/LanguageServer.quark): completamento, help al passaggio del mouse, firma dei metodi, vai alla definizione e le altre.

Questa è la terza versione del piano, con tutte le decisioni prese. `PLAN-3-1.md` e `PLAN-3-2.md` sono le due versioni precedenti, con le misure che hanno portato a queste decisioni.

Versioni e misure:

- LanguageServer: commit `562ebf2` del 22 luglio 2026, installato in `downloaded-quarks`. Dipende dai quark Log, UnitTest2 e Deferred.
- monaco-languageclient 11.0.3, del 15 ottobre 2026, con `@codingame/monaco-vscode-api` 37.6.
- sclang 3.14.1. Le misure sono del 2 dicembre 2026. Le ho fatte con sonde Python che parlano con sclang come farà il core Rust. Le sonde non sono nel repository: i passi da 2 a 4 le rifanno come test.

## Decisioni

1. **Canale:** LSP passa sul ponte TCP che esiste già, senza UDP. `LSPConnection` nasce senza `start`, quindi non apre porte. I messaggi entrano con `prOnReceived`, ed escono da un oggetto nostro al posto di `socket`.
2. **Ricompilazione:** la ricompilazione della libreria di classi non è in piano.
3. **Documenti:** `Document` e `LSPDocument` sono classi nostre, con una vista del testo in unità UTF-16 per il language server.
4. **Quark:** `quarks/ipc` diventa `quarks/TauriIPC`, un quark vero con il manifesto `TauriIPC.quark` e nessuna dipendenza. L'app funziona solo con il quark installato in sclang. In futuro il quark avrà un repository suo.
5. **Registro dei metodi:** una classe `TauriAPI` del nostro quark riprende la parte utile del quark API. I metodi nuovi sono file `apis/<nome>.tauri.scd`. Il quark API non è una dipendenza.
6. **Metodi del ponte:** i 16 metodi `rpc_*` restano nella classe `TauriIPC`, registrati in `TauriAPI` sotto il nome `tauri`. Tengono i nomi senza prefisso, e il protocollo resta il 3.
7. **Language server:** l'utente installa LanguageServer con `Quarks.install("LanguageServer")`. L'app avvia il language client solo se `lsp.available` risponde di sì.
8. **Editor:** `@codingame/monaco-vscode-editor-api` con monaco-languageclient, nel modo "extended". La grammatica e il tema di oggi diventano un'estensione VS Code, e Shiki esce.
9. **Installazione:** gli script `npm run quark:install` e `npm run quark:uninstall` collegano e scollegano la cartella del repository, con `Quarks.install` e `Quarks.uninstall`.
10. **Definizioni in altri file:** un file system in sola lettura serve gli URI `file://`, limitato ai file `.sc`. Rust legge i file, e l'editor li mostra in anteprima (peek).
11. **Lenti:** il comando `supercollider.evaluateSelection` valuta la regione come Cmd+Invio.
12. **API `document`:** per ora solo `document.setCurrent(uri)`. `eval` del ponte usa l'ambiente del `Document` indicato da `document`.

## Misure

### Il nostro quark e la compilazione

| Prova | Risultato |
| --- | --- |
| un metodo di una classe che nomina una classe inesistente | la libreria compila, senza messaggi |
| un file `.scd` caricato con `load` che nomina una classe inesistente | `ERROR: Class not defined.`, e il file non si carica. Con `\Nome.asClass` il file si carica, e il valore è `nil` |
| un'estensione `+ Classe` di una classe inesistente | `ERROR: Class extension for nonexistent class`, ma la libreria compila |
| una sottoclasse di una classe inesistente | la libreria non compila |
| il quark API accanto a LanguageServer | `ERROR: duplicate Class found: 'JSON'`, e la libreria non compila |
| `Quarks.install` con una cartella locale (lettura di `Quarks.sc`) | aggiunge la cartella agli include path di `sclang_conf.yaml`, senza copiarla |
| il nome di un quark installato da una cartella (lettura di `Quark.sc`) | è il nome della cartella, e il manifesto deve chiamarsi `<nome>.quark` |

### Il language server sul ponte

| Prova | Risultato |
| --- | --- |
| sclang senza `SCLANG_LSP_ENABLE` | il ponte è pronto dopo 0,3 s, e `StartUp` gira una volta |
| `LSPConnection([\inPort -> 0, \outPort -> 0])` senza `start` | nessuna porta UDP aperta, e nessun `***LSP READY***` |
| `InitializeProvider(conn, ()).addProviders(capacità, risultato)` | i provider rispondono senza `initialize`, e `risultato` contiene 19 capacità del server |
| `LSPConnection((inPort: p, outPort: q))` | `Message 'key' not understood`: `new` vuole un elenco di associazioni, non un `Event` |
| un `initialize` dopo l'avvio dal codice | `StartUp` riparte: la funzione di prova gira una seconda volta |
| hover con 8 `è`, o con un'emoji, prima del cursore | l'help di `SinOsc` |
| completamento dopo `SinOsc.` sulla riga con le `è` | 345 voci, in 15 pezzi, perché il quark divide i messaggi oltre i 6000 caratteri |
| firma dentro `ar(` sulla riga con le `è` | `Meta_SinOsc:ar(freq = 440.0, phase = 0.0, mul = 1.0, add = 0.0)` |
| modifica incrementale dopo una `è` | il testo vero resta giusto: `"è"; x = 2;` |
| stringhe da 60 KB, 200 KB e 1 MB come parametro di una richiesta sul ponte | arrivano intere, in 25–127 ms andata e ritorno |

## Il quark LanguageServer

- **Documenti:** i provider trovano un documento con `LSPDocument.findByQUuid(uri)`. Lo aggiornano con `initFromLSP`, `applyChange`, `isOpen_` e `documentWasSaved`. Lo leggono con `getLine`, `charRangeForLine`, `string`, `path`, `version` ed `envir`. Le modifiche arrivano come `LSPDocumentChange`.
- **Posizioni:** i provider contano le posizioni sui byte del testo che ricevono.
- **Funzioni:** funzionano completamento, hover, firma, definizione, dichiarazione, implementazione, riferimenti, simboli del documento e del workspace, pieghe e lenti. `selectionRange` fallisce, e le due formattazioni rispondono `null`.
- **Estensioni:** `textDocument/evaluateSelection`, `documentation/search`, 14 comandi di `workspace/executeCommand` e la notifica `supercollider/serverStatus`.
- **Diagnostica:** il quark non manda mai `textDocument/publishDiagnostics`.

## Architettura

```
webview: monaco-vscode-api e monaco-languageclient
   |  comando lsp_send e canale Tauri
core Rust: src-tauri/src/lsp.rs
   |  ponte TCP: metodi lsp.start e lsp.message, notifica lsp
sclang: TauriIPC, TauriAPI, i documenti e LanguageServer
```

### Il quark `quarks/TauriIPC`

- **Manifesto:** `TauriIPC.quark` con nome, versione e descrizione. Licenza, autore e URL si aggiungono quando il quark avrà il suo repository.
- **Classi in `scide_tauri/`:**
  - `TauriIPC`: il trasporto, lo smistamento e i 16 metodi del ponte, come oggi.
  - `TauriAPI`: il registro dei metodi.
  - `Document`, `LSPDocument`, `LSPDocumentView` e `LSPDocumentChange`: i documenti.
- **File in `apis/`:** `lsp.tauri.scd` e `document.tauri.scd`.
- **Classi di LanguageServer:** le nostre classi le nominano solo dentro i metodi, e i file `.scd` le raggiungono con `\Nome.asClass`. Nessuna nostra classe le estende o ne eredita (problema 1).

### I documenti

- `LSPDocument` tiene il testo vero in UTF-8, e applica le modifiche incrementali convertendo le posizioni UTF-16 in byte.
- `findByQUuid` dà al language server una `LSPDocumentView`, con un byte per ogni unità UTF-16. Ogni carattere non ASCII diventa uno spazio, o due fuori dal BMP.
- Così le posizioni di LSP valgono senza conversioni nel client, e la sincronizzazione incrementale funziona.

### Il registro `TauriAPI`

- Riprende da `API.sc` il registro (nome, selettore e funzione), la chiamata con `reply`, il caricamento dei file e l'elenco dei metodi. Lascia fuori la parte OSC, `JSON.sc` e `RPC.sc`.
- Un metodo si chiama `nome.selettore`. Il gestore è `{ |reply, params| }`, con `params` come dizionario, come i metodi `rpc_*`.
- Un errore è un `TauriIPCError` con il codice JSON-RPC, come oggi. Ogni altro errore diventa -32000.
- All'avvio `TauriAPI` carica i file `apis/*.tauri.scd` di ogni quark installato. Il suffisso evita i file `*.api.scd` del quark API, se l'utente lo installa.
- `TauriIPC` registra i suoi metodi `rpc_*` sotto `tauri`. Un nome senza punto, come `eval`, vale `tauri.eval`, quindi lo smistamento passa da un solo punto.
- `hello.methods` resta l'elenco dei metodi del ponte. `apis` elenca i metodi degli altri nomi, come `lsp.start`.

### I metodi `lsp.*`

- `lsp.available` risponde se la classe `LSPConnection` esiste.
- `lsp.start` riceve le capacità del client. Crea la connessione senza `start`, mette l'oggetto nostro al posto di `socket`, e registra i provider con `addProviders`.
- `lsp.start` restituisce le capacità del server, senza `selectionRangeProvider` e senza la formattazione. Una seconda chiamata restituisce le stesse capacità.
- `lsp.message` riceve un messaggio LSP e lo passa a `prOnReceived` con l'intestazione `Content-Length`. Arriva come notifica JSON-RPC, quindi il ponte non risponde.
- L'oggetto al posto di `socket` ricompone i pezzi da 6000 caratteri. Per ogni messaggio intero manda al core la notifica `lsp`, con il messaggio come stringa.

### Il core Rust

- Avvia sclang senza `SCLANG_LSP_ENABLE`, e senza `--include-path` per il nostro quark (problema 2).
- Se sclang scrive `*** Welcome` e il ponte non si collega entro 1 s, lo stato diventa "failed", con il comando per installare il quark.
- Confronta `protocol` di `hello` con il valore che si aspetta.
- Al primo `initialize` del frontend chiama `lsp.start` sul ponte. Risponde con le capacità del server, e le salva per gli `initialize` successivi (problema 3).
- Non inoltra `initialized`, `shutdown` ed `exit`, e risponde da solo a `shutdown` (problema 4).
- Inoltra tutti gli altri messaggi del frontend con `lsp.message`, e manda al frontend ogni notifica `lsp`.
- Dopo un timeout, risponde con un errore alle richieste rimaste senza risposta (problema 6).

### Il frontend

- L'editor usa `@codingame/monaco-vscode-editor-api` 37.6, che sostituisce `monaco-editor` con un alias in `overrides`.
- Dopo il `ready` del ponte, il frontend chiama `lsp.available`. Se LanguageServer manca, l'editor funziona senza language client.
- Il language client usa un trasporto sopra il comando `lsp_send` e il canale Tauri.
- La grammatica `supercollider.tmLanguage.json` e il tema github-dark diventano un'estensione VS Code registrata a runtime.
- Cmd+Invio e Cmd+. restano come oggi.

## Problemi

### 1. Il nostro quark deve funzionare senza LanguageServer

- Una sottoclasse di una classe di LanguageServer blocca la compilazione quando LanguageServer manca (misurato).
- Un'estensione scrive un errore nella post window a ogni avvio (misurato).
- Un riferimento dentro un metodo di una classe compila sempre (misurato). In un file `.scd` lo stesso riferimento impedisce il caricamento del file, quindi i file usano `\Nome.asClass` (misurato).

### 2. Un quark installato non va passato con `--include-path`

- Oggi Rust e i test passano `quarks/ipc` con `--include-path`. Con il quark anche installato, sclang trova ogni classe due volte e non compila, come per `JSON`.
- Rust smette di passarlo. I test trovano il quark installato, e falliscono subito con un messaggio chiaro se manca.
- `tests/sclang` resta passato con `--include-path`, perché serve solo ai test.

### 3. `initialize` riesegue l'avvio

- `InitializeProvider` esegue di nuovo `thisProcess.platform.startup` e `StartUp.run` a ogni `initialize` (misurato).
- Per questo Rust non inoltra mai `initialize`, e `lsp.start` registra i provider senza passare da `initialize`.

### 4. `shutdown` ed `exit` chiudono sclang

- `shutdown` esegue `ShutDown.run` e `Server.quitAll`. `exit` chiude sclang dopo 1 s (misurato nella prima versione).
- Un client LSP li manda quando si ferma, quindi Rust non li inoltra.

### 5. Dipendiamo da dettagli interni di LanguageServer

- Usiamo `LSPConnection.new`, `InitializeProvider:addProviders`, `prOnReceived`, la variabile `socket` con `sendRaw`, e l'interfaccia dei documenti.
- Un aggiornamento del quark può cambiarli. I test d'integrazione coprono ognuno di questi punti, e questo piano annota il commit provato, `562ebf2`.
- `LSPConnection.new` accetta solo un elenco di associazioni (misurato). Con un `Event` fallisce.

### 6. Richieste senza risposta

- Il quark scarta in silenzio una richiesta senza provider. Misurato dopo una ricompilazione: nessuna risposta.
- Una risposta del client con `result: null` non raggiunge la richiesta del quark che l'aspetta, perché `prHandleMessage` controlla che `result` non sia `nil` (lettura del codice). Succede con `workspace/configuration`, ed è innocuo.
- Rust chiude con un errore ogni richiesta rimasta aperta oltre il timeout.

### 7. I limiti della vista UTF-16

- La vista sostituisce ogni carattere non ASCII con spazi. In SuperCollider questi caratteri stanno in stringhe, simboli e commenti, quindi la sintassi resta la stessa.
- Lo spazio vale anche dentro un simbolo, o in un carattere letterale come `$è`. Lì può cambiare il risultato di un completamento o di un hover.
- Il codice dell'utente legge sempre il testo vero, per esempio con `Document.current.text`.

### 8. Il registro esegue codice

- `TauriAPI` esegue i file `*.tauri.scd` di ogni quark installato. Un quark può quindi aggiungere metodi al ponte, con la stessa fiducia che serve per installarlo.
- Un errore in un file compare solo al caricamento, nella post window. Il metodo manca poi da `apis`, e i test lo rivelano.

### 9. Ricompilazione

- Non è in piano. Se l'utente ricompila dal codice, per esempio con `thisProcess.recompile`, il language server e i documenti spariscono fino al riavvio di sclang.

### 10. monaco-vscode-api nel nostro frontend

- `@codingame/monaco-vscode-editor-api` 37.6 corrisponde a monaco-editor 0.57.0, e oggi usiamo la 0.58.0. Con monaco-languageclient l'albero conta 68 pacchetti, 42 dei quali sono `@codingame/*` (misurato con la regola dei 7 giorni).
- Le API di VS Code partono una volta per pagina, prima del primo editor. `main.tsx` usa `React.StrictMode`, che in sviluppo esegue due volte gli effetti. L'avvio delle API va quindi fuori dai componenti.
- Non provati: Vite 8, le scorciatoie con `addAction` nel modo "extended", e i worker dell'editor e di TextMate. Non è provato neanche il driver della skill, che scrive nell'editor con gli eventi di EditContext.

## Alternative scartate

| Alternativa | Perché no |
| --- | --- |
| UDP con `socket2` | Con `SO_SNDBUF` alto i datagrammi arrivano a 65 507 byte. Restano però le porte, il rischio di `Server.killAll` e il parser del quark che non si riprende dopo una perdita. |
| il quark API come dipendenza | Definisce `JSON` come LanguageServer. Con i due quark la libreria non compila, anche nella SC IDE. |
| `SCLANG_LSP_ENABLE` | `StartUp` e `startup.scd` aspettano `initialize`, quindi il ponte parte solo dopo il language client. |
| un link simbolico a `scide_vscode` del quark | Funziona, ma le posizioni restano in byte. |
| provider Monaco scritti da noi | L'editor passa a monaco-vscode-api. |

## Idee

- **Metodi del ponte nei file.** In seguito i 16 metodi `rpc_*` possono passare ai file, uno alla volta, con gli stessi test.
- **Ricarica dei file.** Un metodo `tauri.reload` può ricaricare i file `*.tauri.scd` senza riavviare sclang.
- **Contributi a monte.** Per LanguageServer: `new` con un `Event`, le posizioni in UTF-16, un `initialize` che non riesegue l'avvio, e le risposte `null`.
- **Versione del quark.** La barra di stato può mostrare la versione installata, e avvisare se `protocol` non è quello atteso.
- **Stato di scsynth.** La notifica `supercollider/serverStatus` può alimentare la barra di stato.

## Passi

Un commit per passo su `feat/lsp`.

0. Il branch, con `PLAN-3-1.md`, `PLAN-3-2.md` e questo piano.
1. Il quark vero:
   - la cartella `quarks/TauriIPC`, con `TauriIPC.quark` e un README
   - gli script `quark:install` e `quark:uninstall`, che esegui tu perché cambiano il tuo `sclang_conf.yaml`
   - Rust e i test smettono di passare la cartella con `--include-path`
   - lo stato "failed" se il quark manca, e il controllo di `protocol`
   - i test del ponte passano con il quark installato
2. Il registro `TauriAPI`:
   - il caricamento dei file `*.tauri.scd` e lo smistamento da un solo punto
   - i metodi `rpc_*` registrati sotto `tauri`, con i nomi di oggi
   - `apis` aggiornato in `TauriIPC.sc`, in `protocol.ts` e nei test
3. I documenti e i metodi `lsp.*` e `document.*`, con test d'integrazione sullo sclang vero:
   - `lsp.available`, `lsp.start`, `lsp.message` e le notifiche `lsp`
   - righe con `è` ed emoji, modifiche incrementali e documenti grandi
   - `StartUp` che gira una volta, e nessuna porta UDP aperta
   - `document.setCurrent`, e `eval` con l'ambiente del `Document`
4. La sessione LSP in Rust, in `src-tauri/src/lsp.rs`:
   - `initialize` con `lsp.start`, i filtri, l'inoltro nei due sensi e i timeout
   - il comando `lsp_send` e il canale verso il frontend
   - test unitari con un finto ponte, e test d'integrazione per ogni funzione
   - il controllo `tsc` dei messaggi registrati, con i tipi di `vscode-languageserver-protocol`
5. La prova isolata del frontend:
   - `@codingame/monaco-vscode-editor-api` 37.6 e monaco-languageclient 11.0.3, con Vite 8 e React 19, nel modo "extended"
   - `@typefox/monaco-editor-react` 8.0.3, oppure un componente nostro attorno a `EditorApp`
   - i colori di oggi, Cmd+Invio e Cmd+.
   - `npm run build` e i controlli del driver della skill
   - se la prova fallisce, mi fermo e ne parliamo
6. Il frontend completo: il trasporto Tauri, il client avviato solo con `lsp.available`, le definizioni in sola lettura, le lenti e `document.setCurrent`.
7. `CLAUDE.md`, `SKILL.md` e la prova nell'app vera. Poi push e PR verso `main`. Prima del merge mi fermo e chiedo conferma.

## Verifica

- `cargo test`, `npm run test:bridge`, `npm test` e `npm run build` passano.
- Nell'app vera, con il driver della skill:
  - il completamento dopo `SinOsc.`, l'hover su `SinOsc` e la firma dentro `ar(`
  - le stesse funzioni su una riga con caratteri accentati
  - l'anteprima della definizione di `SinOsc`
  - una ricarica della webview, senza un secondo avvio di `startup.scd`
- Senza LanguageServer, l'app parte e l'editor funziona senza language client.
- Senza il nostro quark, la barra di stato dice come installarlo.

## Fuori da questa iterazione

- La ricompilazione della libreria di classi.
- Le schede, e "apri e salva".
- La finestra dell'help, i simboli di tutto il workspace e i comandi del server (`executeCommand`).
- La diagnostica, che il quark non fornisce.
- La pubblicazione del quark nel suo repository.
