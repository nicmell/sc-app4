# Piano: le funzioni del language server nell'editor, iterazione 3

## Contesto

L'obiettivo è portare nell'editor le funzioni del quark [LanguageServer](https://github.com/scztt/LanguageServer.quark): completamento, help al passaggio del mouse, firma dei metodi, vai alla definizione e le altre.

Questa è la seconda versione del piano. Tiene conto delle decisioni dell'utente e delle misure fatte per verificarle. Le decisioni ancora aperte sono nella sezione "Decisioni da prendere".

Versioni e misure:

- LanguageServer: commit `562ebf2` del 22 luglio 2026, installato in `downloaded-quarks`. Dipende dai quark Log, UnitTest2 e Deferred.
- [API](https://github.com/crucialfelix/API), repository `crucialfelix/API`: commit `4bab7b5` del 30 gennaio 2015, versione 2.0.2. Oggi non è installato.
- monaco-languageclient 11.0.3, del 15 ottobre 2026, con `@codingame/monaco-vscode-api` 37.6.
- sclang 3.14.1. Le misure sono del 2 dicembre 2026. Le ho fatte con sonde Python che parlano LSP su UDP come farà il core Rust. Le sonde non sono nel repository: i passi 2 e 3 le rifanno come test.

## Decisioni prese

1. **UDP:** i messaggi LSP passano su UDP, e Rust usa `socket2` per alzare i limiti dei datagrammi.
2. **Ricompilazione:** la ricompilazione della libreria di classi non è in piano.
3. **Documenti:** `Document` e `LSPDocument` sono classi nostre, in `quarks/ipc/scide_tauri`.
4. **Quark:** `quarks/ipc` diventa un quark vero, con il manifesto `.quark`. L'app funziona solo con il quark installato in sclang. In futuro il quark avrà un repository suo.
5. **Editor:** l'editor passa a `@codingame/monaco-vscode-editor-api` con monaco-languageclient, al posto di provider Monaco scritti da noi.
6. **Language server:** l'utente installa LanguageServer con `Quarks.install("LanguageServer")`, e l'app avvia il language client solo se il quark è installato. Nuove API del quark API avviano il language server e gestiscono i documenti. API diventa una dipendenza del nostro quark.

## Misure

Quark e compilazione:

| Prova | Risultato |
| --- | --- |
| API e LanguageServer compilati insieme | `ERROR: duplicate Class found: 'JSON'`, poi `Library has not been compiled successfully` |
| un nostro metodo che nomina una classe inesistente | la libreria compila, senza messaggi |
| un'estensione `+ Classe` di una classe inesistente | `ERROR: Class extension for nonexistent class`, ma la libreria compila |
| una sottoclasse di una classe inesistente | la libreria non compila |
| `Quarks.install` con una cartella locale (lettura di `Quarks.sc`) | aggiunge la cartella agli include path di `sclang_conf.yaml` senza copiarla, e installa le dipendenze |
| nome di un quark installato da una cartella (lettura di `Quark.sc`) | è il nome della cartella, e il manifesto deve chiamarsi `<nome>.quark` |

Language server avviato dal codice, senza `SCLANG_LSP_ENABLE`, con una prima versione delle nostre classi dei documenti:

| Prova | Risultato |
| --- | --- |
| avvio di sclang | il ponte è pronto dopo 0,3 s, e `StartUp` gira una volta |
| `LSPConnection([\inPort -> p, \outPort -> q]).start`, poi `InitializeProvider(conn, ()).addProviders(capacità, risultato)` | i provider rispondono senza `initialize`, e `risultato` contiene le capacità del server |
| `LSPConnection((inPort: p, outPort: q))` | `Message 'key' not understood`: `new` vuole un elenco di associazioni, non un `Event` |
| un `initialize` dopo l'avvio dal codice | `StartUp` riparte: la funzione di prova gira una seconda volta |
| hover con 8 `è`, o con un'emoji, prima del cursore | l'help di `SinOsc` |
| completamento dopo `SinOsc.` sulla riga con le `è` | 345 voci |
| firma dentro `ar(` sulla riga con le `è` | `Meta_SinOsc:ar(freq = 440.0, phase = 0.0, mul = 1.0, add = 0.0)` |
| modifica incrementale dopo una `è` | il testo vero resta giusto: `"è"; x = 2;` |

UDP:

| Prova | Risultato |
| --- | --- |
| datagrammi con il buffer di invio di default | al massimo 9216 byte (`net.inet.udp.maxdgram`) |
| datagrammi con `SO_SNDBUF` a 1 MB, come permette `socket2` | fino a 65 507 byte. 65 508 falliscono con `Message too long`, il limite di IPv4 |
| `didOpen` di 58 770 byte in un solo datagramma | sclang lo riceve, e l'hover sull'ultima riga risponde |
| `socket2` in `Cargo.lock` | c'è già, alla versione 0.6.5, come dipendenza indiretta |

## Il quark LanguageServer

- **Trasporto:** UDP su 127.0.0.1, con l'intestazione `Content-Length` di LSP. sclang divide le sue risposte in datagrammi da 6000 byte.
- **Avvio con la variabile:** con `SCLANG_LSP_ENABLE`, il quark parte da solo, e `StartUp.run` e `startup.scd` aspettano la richiesta `initialize`. Questo piano non usa la variabile.
- **Documenti:** i provider leggono il testo con `LSPDocument.findByQUuid(uri)`, poi con `getLine`, `charRangeForLine` e `string`. Contano le posizioni sui byte di quel testo.
- **Funzioni:** funzionano completamento, hover, firma, definizione, dichiarazione, implementazione, riferimenti, simboli del documento e del workspace, pieghe e lenti. `selectionRange` fallisce, e le due formattazioni rispondono `null`.
- **Estensioni:** `textDocument/evaluateSelection`, `documentation/search`, 14 comandi di `workspace/executeCommand` e la notifica `supercollider/serverStatus`.
- **Diagnostica:** il quark non manda mai `textDocument/publishDiagnostics`.

## Architettura

```
webview: monaco-vscode-api e monaco-languageclient
   |  comando lsp_send e canale Tauri
core Rust: src-tauri/src/lsp.rs  -- ponte TCP: lsp.available, lsp.start --+
   |  UDP con socket2                                                     |
sclang: LanguageServer e il nostro quark  <-------------------------------+
```

### Il nostro quark

- **Manifesto:** `<nome>.quark` con nome, versione, autore, licenza e la dipendenza da API (D1, D2).
- **Classi in `scide_tauri/`:** `TauriIPC` com'è oggi, più `Document`, `LSPDocument`, `LSPDocumentView` e `LSPDocumentChange`.
- **Vista UTF-16:** `LSPDocument` tiene il testo vero in UTF-8. `findByQUuid` dà al language server una `LSPDocumentView`, con un byte per ogni unità UTF-16. Ogni carattere non ASCII diventa uno spazio, o due fuori dal BMP. Così le posizioni di LSP valgono senza conversioni nel client.
- **API in `apis/`:**
  - `lsp.available` risponde se la classe `LSPConnection` esiste.
  - `lsp.start` avvia il language server sulle porte date e registra i provider per le capacità del client. Restituisce le capacità del server, senza quelle che non funzionano.
  - `document.*` è da definire in D7.
- **Classi di LanguageServer:** il quark le nomina solo dentro i metodi. Non le estende e non ne eredita (problema 2).

### Il core Rust

- Avvia sclang senza `SCLANG_LSP_ENABLE`, e senza `--include-path` per il nostro quark (problema 3).
- Se sclang scrive `*** Welcome` e il ponte non si collega entro 1 s, lo stato diventa "failed", con il comando per installare il quark.
- Confronta `protocol` di `hello` con il valore che si aspetta.
- Al primo `initialize` del frontend sceglie due porte libere e chiama `lsp.start` sul ponte. Risponde con le capacità del server, e le salva per gli `initialize` successivi.
- Non inoltra `initialized`, `shutdown` ed `exit` (problemi 4 e 5).
- Inoltra tutto il resto nei due sensi, comprese le richieste di sclang al client, come `workspace/configuration`.
- Su UDP alza `SO_SNDBUF` e `SO_RCVBUF` con `socket2`. Divide i messaggi oltre 65 000 byte, e ricompone quelli in arrivo. Ogni richiesta ha un timeout.

### Il frontend

- L'editor usa `@codingame/monaco-vscode-editor-api` 37.6, che sostituisce `monaco-editor` con un alias in `overrides`.
- Dopo il `ready` del ponte, il frontend chiede `lsp.available`. Se LanguageServer manca, l'editor funziona senza language client.
- Il language client usa un trasporto sopra il comando `lsp_send` e il canale Tauri, senza WebSocket.
- Cmd+Invio e Cmd+. restano come oggi.

## Problemi

### 1. API e LanguageServer non possono stare insieme

- Entrambi definiscono la classe `JSON`, in un `JSON.sc` nella radice del quark. Misurato: con i due quark la libreria di classi non compila.
- Il guasto non riguarda solo l'app. Anche la SC IDE compila le cartelle di `sclang_conf.yaml`, quindi API accanto a LanguageServer rompe anche lei.
- In API, `JSON` serve solo alle risposte via OSC (`mountOSC` e `mountDuplexOSC`) e ai file `apis/` del quark. Il ponte usa `API.async`, che non la tocca.
- Le strade possibili sono in D1.

### 2. Il nostro quark deve compilare senza LanguageServer

- Una sottoclasse di una classe di LanguageServer, come `InitializeProvider`, blocca la compilazione quando LanguageServer manca (misurato).
- Un'estensione, come `+ LSPConnection`, scrive un errore nella post window a ogni avvio (misurato).
- Un riferimento dentro un metodo compila sempre (misurato). A runtime vale `nil` se la classe manca, e `lsp.available` lo controlla prima.

### 3. Un quark installato non va passato con `--include-path`

- Oggi Rust e i test passano `quarks/ipc` con `--include-path`. Con il quark anche installato, sclang trova ogni classe due volte e non compila, come per `JSON`.
- Rust smette di passarlo. I test trovano il quark installato, e falliscono subito con un messaggio chiaro se manca.
- `tests/sclang` resta passato con `--include-path`, perché serve solo ai test.

### 4. `initialize` riesegue l'avvio

- `InitializeProvider` esegue di nuovo `thisProcess.platform.startup` e `StartUp.run` a ogni `initialize`. Misurato anche con l'avvio dal codice: la funzione di prova in `StartUp` è partita una seconda volta.
- Per questo Rust non inoltra mai `initialize`, e `lsp.start` registra i provider senza passare da `initialize`.

### 5. `shutdown` ed `exit` chiudono sclang

- `shutdown` esegue `ShutDown.run` e `Server.quitAll`. `exit` chiude tutti i socket e chiude sclang dopo 1 s. Misurato nella prima versione: sclang è uscito 1,08 s dopo `exit`.
- Un client LSP manda i due messaggi quando si ferma. Rust non li inoltra, e risponde da solo a `shutdown`.

### 6. I limiti della vista UTF-16

- La vista sostituisce ogni carattere non ASCII con spazi. Il language server lavora sulla sintassi di SuperCollider, dove i caratteri non ASCII stanno in stringhe, simboli e commenti.
- Lo spazio vale anche dentro un simbolo, o in un carattere letterale come `$è`. Lì può cambiare il risultato di un completamento o di un hover.
- Il codice dell'utente legge sempre il testo vero, per esempio con `Document.current.text`.

### 7. UDP

- `socket2` alza il limite da 9216 a 65 507 byte per datagramma (misurato). Un messaggio più lungo, come il `didOpen` di un file grande, va diviso. Il quark ricompone i pezzi (misurato con 200 KB in pezzi da 8000 byte).
- Se un datagramma verso sclang si perde, il parser del quark non si riprende. Dopo un JSON non valido, il parser non svuota il suo buffer (lettura di `prParseMessage`). Su 127.0.0.1 non ho visto perdite.

### 8. Una porta occupata chiude tutti gli scsynth

- Se `start` non riesce ad aprire la porta, il quark chiama `Server.killAll`. `Server.killAll` chiude ogni scsynth del computer, anche quello della SC IDE (lettura del codice).
- Rust sceglie le porte libere subito prima di `lsp.start`.

### 9. Ricompilazione

- Non è in piano. Se l'utente ricompila dal codice, per esempio con `thisProcess.recompile`, il language server e i documenti spariscono fino al riavvio di sclang.
- Dopo una ricompilazione, le richieste del client finiscono nel timeout di Rust.

### 10. monaco-vscode-api nel nostro frontend

- `@codingame/monaco-vscode-editor-api` 37.6 corrisponde a monaco-editor 0.57.0, e oggi usiamo la 0.58.0. Con le dipendenze di monaco-languageclient l'albero conta 68 pacchetti, 42 dei quali sono `@codingame/*` (misurato con la regola dei 7 giorni).
- Le API di VS Code partono una volta per pagina, prima del primo editor. `main.tsx` usa `React.StrictMode`, che in sviluppo esegue due volte gli effetti dei componenti. L'avvio delle API va quindi fuori dai componenti.
- Nel modo "extended", Monarch e `monaco.languages` sono spenti. Shiki esce, e la colorazione passa al servizio TextMate di VS Code (D4).
- Non provati: Vite 8, le scorciatoie definite con `addAction`, i worker dell'editor e di TextMate. Non è provato neanche il driver della skill, che scrive nell'editor con gli eventi di EditContext.

### 11. I file `apis/` di API diventano chiamabili

- `API.loadAll` carica i file `apis/*.api.scd` di ogni quark installato. Quelli di API espongono anche `interpreter.interpret`, cioè codice qualsiasi.
- Il ponte lo permette già con `eval`, quindi il rischio non cambia.

### 12. API è fermo dal 2015

- Il suo ultimo commit è del 30 gennaio 2015. Ogni correzione, compreso il nome di `JSON`, passa da un fork (D1).

## Decisioni da prendere

### D1. Il conflitto di `JSON`

- **a. Un fork di API,** con `JSON` rinominata, per esempio in `APIJSON`, in `API.sc` e nei file `apis/`. Il nostro manifesto dipende dall'URL del fork.
- **b. Escludere `JSON.sc` di API** con `LanguageConfig.addExcludePath`. Cambia la configurazione dell'utente, e le API che usano `JSON` funzionano solo con LanguageServer installato. Non ho provato l'esclusione di un singolo file.
- **c. Nessuna dipendenza da API.** I metodi nuovi diventano metodi `rpc_*` di `TauriIPC`, come gli altri del ponte. È la strada più semplice, ma lascia il punto 6 delle decisioni prese.
- **Raccomando a.** Il fork va creato sul tuo account GitHub, quindi serve il tuo via libera.

### D2. Il nome del quark

- Quarks prende il nome dalla cartella, e legge il manifesto `<nome>.quark`. Con la cartella di oggi, il quark si chiama `ipc`.
- **Proposta:** la cartella diventa `quarks/TauriIPC`, con `TauriIPC.quark`, come la classe principale.
- Restano da scegliere la licenza, l'autore e l'URL del futuro repository.

### D3. L'installazione durante lo sviluppo

- `Quarks.install("<repository>/quarks/TauriIPC")` crea un collegamento alla cartella del repository. Ogni modifica è quindi già installata, e basta riavviare sclang.
- L'installazione cambia `sclang_conf.yaml` dell'utente, e clona API in `downloaded-quarks`.
- **Proposta:** due script, `npm run quark:install` e `npm run quark:uninstall`, che eseguono `Quarks.install` e `Quarks.uninstall` con sclang. Li esegui tu, una volta.

### D4. Il modo dell'editor

- **a. "extended":** la grammatica `supercollider.tmLanguage.json` e il tema github-dark diventano un'estensione VS Code registrata a runtime. I temi di Shiki sono già temi VS Code. Shiki e `@shikijs/monaco` escono.
- **b. "classic":** restano le API di Monaco, e forse Shiki. Non provato.
- **Raccomando a.** La guida di monaco-languageclient lo consiglia, e usa la stessa grammatica e lo stesso tema di oggi. La prova del passo 4 lo verifica.

### D5. Le definizioni in altri file

- Le definizioni portano nei file `.sc` della libreria di classi e dei quark. Oggi l'editor ha un solo documento.
- **Proposta:** un file system in sola lettura per gli URI `file://`, servito da un comando Rust limitato ai file `.sc`. L'anteprima (peek) mostra il file dentro l'editor.

### D6. Le lenti sopra le regioni

- Il quark mette una lente sopra ogni regione `( )`, con il comando `supercollider.evaluateSelection`.
- **Proposta:** registrare il comando, che valuta la regione come Cmd+Invio.

### D7. L'API `document`

- LSP sincronizza già il testo con `didOpen` e `didChange`.
- **Proposta minima:** `document.setCurrent(uri)` quando l'editor cambia documento, così `Document.current` in sclang punta al documento dell'editor. `eval` del ponte usa poi l'ambiente del `Document` indicato da `document`.
- In seguito: le richieste da sclang all'editor, come `Document.open` e la selezione.

## Idee

- **LSP sul ponte TCP.** Un metodo `lsp.message` passa i messaggi a `prOnReceived` della connessione. Al posto del socket, un oggetto nostro rimanda le risposte sul ponte. Così non servono porte né `socket2`, e sparisce il rischio di `Server.killAll`. Dipende però da due dettagli privati del quark, `prOnReceived` e la variabile `socket`.
- **Contributi a monte.** Per LanguageServer: `new` con un `Event`, le posizioni in UTF-16, e un `initialize` che non riesegue l'avvio senza la variabile. Per API: il nome di `JSON`.
- **Versione del quark.** Il quark avrà rilasci suoi. La barra di stato può mostrare la versione installata, e avvisare se `protocol` non è quello atteso.
- **Stato di scsynth.** La notifica `supercollider/serverStatus` può alimentare la barra di stato, in un'iterazione successiva.

## Passi

Un commit per passo su `feat/lsp`. I passi aspettano le decisioni.

0. Il branch e questo piano, aggiornato con le decisioni.
1. Il quark vero:
   - la cartella con il manifesto, il README e la dipendenza da API (D1, D2)
   - gli script di installazione (D3)
   - Rust e i test smettono di passare la cartella con `--include-path`
   - lo stato "failed" se il quark manca, e il controllo di `protocol`
   - i test del ponte passano con il quark installato
2. Le classi dei documenti e le API `lsp.available` e `lsp.start`, con test d'integrazione sullo sclang vero:
   - righe con `è` ed emoji, modifiche incrementali e documenti grandi
   - `StartUp` che gira una sola volta
3. La sessione LSP in Rust, in `src-tauri/src/lsp.rs`:
   - UDP con `socket2`, divisione e ricomposizione dei messaggi
   - `initialize` gestito da Rust, i filtri, l'inoltro nei due sensi e i timeout
   - test unitari con un finto sclang, e test d'integrazione per ogni funzione
4. La prova isolata del frontend:
   - `@codingame/monaco-vscode-editor-api` 37.6 e monaco-languageclient 11.0.3 con Vite 8 e React 19, nel modo di D4
   - `@typefox/monaco-editor-react` 8.0.3, oppure un componente nostro attorno a `EditorApp`
   - l'editor mostra i colori di oggi, e Cmd+Invio e Cmd+. funzionano
   - `npm run build` passa, e il driver della skill passa i suoi controlli
   - se la prova fallisce, mi fermo e torniamo alle decisioni
5. Il frontend completo: il trasporto Tauri, il client avviato solo con `lsp.available`, le definizioni (D5), le lenti (D6) e `document.setCurrent` (D7).
6. `CLAUDE.md`, `SKILL.md` e la prova nell'app vera. Poi push e PR verso `main`. Prima del merge mi fermo e chiedo conferma.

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
