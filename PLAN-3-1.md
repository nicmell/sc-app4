# Piano: le funzioni del language server nell'editor, iterazione 3

## Contesto

L'obiettivo è portare nell'editor le funzioni del quark [LanguageServer](https://github.com/scztt/LanguageServer.quark): completamento, help al passaggio del mouse, firma dei metodi, vai alla definizione e le altre. La richiesta indica [monaco-languageclient](https://github.com/TypeFox/monaco-languageclient) per il lato frontend.

Questo documento è una bozza da rivedere. Raccoglie le misure, i problemi trovati, l'architettura proposta e le decisioni da prendere.

Versioni e misure:

- LanguageServer: commit `562ebf2` del 22 luglio 2026, installato in `downloaded-quarks`. Dipende dai quark Log, UnitTest2 e Deferred.
- monaco-languageclient 11.0.3, del 15 ottobre 2026.
- sclang 3.14.1. Le misure sono del 2 dicembre 2026. Le ho fatte con sonde Python che parlano LSP su UDP come farebbe il core Rust. Le sonde non sono nel repository: il passo 2 le rifà come test Rust.

## Come funziona il quark

- **Attivazione:** il quark parte solo se l'ambiente di sclang contiene `SCLANG_LSP_ENABLE`.
- **Trasporto:** UDP su 127.0.0.1. sclang ascolta su `SCLANG_LSP_CLIENTPORT` (57210 se manca) e risponde su `SCLANG_LSP_SERVERPORT` (57211 se manca). Ogni messaggio ha l'intestazione `Content-Length` di LSP. sclang divide i suoi messaggi in datagrammi da 6000 byte.
- **Pronto:** quando la porta è aperta, sclang scrive `***LSP READY***` su stdout.
- **Avvio:** il quark sostituisce `Main:startup` con `SystemOverwrites/extMain.sc`. Con `SCLANG_LSP_ENABLE`, `StartUp.run` e `startup.scd` partono solo quando arriva la richiesta `initialize`.
- **Documenti:** `LSPDocument` e una classe `Document` stanno nella cartella `scide_vscode/` del quark. Tengono una copia del testo di ogni documento aperto.
- **Diagnostica:** il quark non manda mai `textDocument/publishDiagnostics`. Con il quark, l'editor non può sottolineare gli errori di sintassi.

## Cosa risponde il quark

Misure con `-i tauri` e la cartella del problema 1, su un documento piccolo.

| Metodo | Esito misurato | Note |
| --- | --- | --- |
| `initialize` | 0,3 s | |
| `textDocument/didOpen`, `didChange`, `didClose`, `didSave` | funzionano | `didChange` incrementale: vedi il problema 5 |
| `textDocument/completion` | 73 KB di voci dopo `SinOsc.`, in 32 ms | senza `context` fallisce con `DoesNotUnderstandError`. Le voci sono snippet (`insertTextFormat` 2) |
| `textDocument/hover` | markdown dall'help SCDoc, 1,4 KB per `SinOsc` | contiene HTML (`<sup>`) |
| `textDocument/signatureHelp` | `Meta_SinOsc:ar(freq = 440.0, phase = 0.0, mul = 1.0, add = 0.0)`, in 94 ms | |
| `textDocument/definition`, `declaration` | un file della libreria di classi, per esempio `Osc.sc` alla riga 21 | solo la riga: `character` vale sempre 0 |
| `textDocument/implementation` | file del core e dei quark, in 153 ms | |
| `textDocument/references` | in 10 ms | |
| `textDocument/documentSymbol` | un simbolo `[block 0]` per ogni regione | |
| `textDocument/foldingRange` | una piega per ogni regione | |
| `textDocument/codeLens` | una lente per ogni regione, con il comando `supercollider.evaluateSelection` | il comando appartiene all'estensione VS Code: dobbiamo definirlo noi |
| `workspace/symbol` | da 0,17 a 0,25 s per `SinOsc` | |
| `textDocument/selectionRange` | fallisce con `DoesNotUnderstandError` | |
| `textDocument/formatting` | `null` | il formattatore è spento e chiede `sclang-format` in un percorso fisso del computer dell'autore |
| `textDocument/onTypeFormatting` | `null` | dichiarato fra le capacità |
| `textDocument/evaluateSelection` (estensione) | `{"result": "3"}` per `1 + 2` | valuta nell'ambiente del documento e scrive il risultato nella post window |
| `documentation/search` (estensione) | l'URI del file HTML dell'help | |
| `workspace/executeCommand` | non provato | 14 comandi con effetti sul server, come `bootServer`, `cmdPeriod` e `showScope` |
| da sclang: `supercollider/serverStatus` | notifica con lo stato di scsynth | |
| da sclang: `workspace/configuration` | richiesta subito dopo `initialize` | chiede le impostazioni `supercollider.sclang.*` |

## Problemi

### 1. Con `-i tauri` i documenti del quark non esistono

- sclang compila una cartella `scide_<nome>` solo con `-i <nome>`. Con `-i tauri` mancano `LSPDocument` e `Document`. Ogni metodo che legge un documento fallisce con `Message 'findByQUuid' not understood` (misurato su hover, completamento, simboli, pieghe e lenti).
- Con `-i vscode` i documenti ci sono, ma manca `scide_tauri/TauriIPC.sc`, e il ponte non parte (misurato: nessun `ready`).
- Passare `--include-path .../LanguageServer/scide_vscode` non basta. sclang salta la cartella per il suo nome anche quando è la radice di un include path (misurato).
- Funziona una cartella `scide_tauri/` che contiene un link simbolico alla cartella `scide_vscode` del quark. Misurato: hover corretto, nessun errore di compilazione, `ready` con `ide` "tauri".
- **Proposta:** a ogni avvio, Rust crea la cartella con il link nella cartella dati dell'app e la passa con `--include-path`.
- **Effetto collaterale:** nel nostro sclang compare la classe `Document`, implementata da `LSPDocument`. Oggi `Document` non esiste.

### 2. Il ponte parte solo dopo `initialize`

- TauriIPC si avvia da `StartUp.add`. Con il quark attivo, `StartUp.run` aspetta la richiesta `initialize`.
- Misurato: nessun `ready` 3 s dopo `***LSP READY***`, poi `ready` 0,09 s dopo la risposta a `initialize`.
- Se il client LSP è il frontend, la barra di stato resta su "starting" finché la webview non si collega. Senza webview il ponte non parte mai.
- **Proposta:** Rust manda `initialize` appena legge `***LSP READY***` su stdout.

### 3. Un secondo `initialize` riesegue l'avvio

- Ogni `initialize` richiama `thisProcess.platform.startup` e `StartUp.run`.
- Misurato: una funzione di prova in `StartUp` è partita due volte, e TauriIPC ha aperto una seconda connessione con un secondo `ready`.
- Un client LSP manda `initialize` ogni volta che parte, per esempio a ogni ricarica della webview (Cmd+R o un ricaricamento completo di Vite).
- **Proposta:** solo Rust manda `initialize`, una volta per sessione. Se il frontend manda `initialize`, Rust risponde con il risultato salvato.

### 4. `shutdown` ed `exit` chiudono sclang

- `shutdown` esegue `ShutDown.run`, `Server.quitAll` e `Archive.write`, poi chiude sclang dopo 2 s se `exit` non arriva. `exit` chiude tutti i socket e chiude sclang dopo 1 s.
- Misurato: sclang è uscito 1,08 s dopo `exit`, con codice 0.
- Un client LSP manda `shutdown` ed `exit` quando si ferma.
- **Proposta:** Rust non inoltra `shutdown` ed `exit` del frontend, e risponde da solo a `shutdown`.

### 5. Le posizioni sono in byte, non in UTF-16

- LSP conta `character` in unità UTF-16. Il quark lo somma a un indice in byte (`String:lineCharToIndex`). Ogni carattere non ASCII prima del cursore, sulla stessa riga, sposta la posizione.
- Misurato sulla riga `"èèèèèèèè"; SinOsc.ar(440);`: l'hover alla colonna UTF-16 14 dà `null`, alla colonna in byte 22 dà l'help di `SinOsc`. Il completamento dopo `SinOsc.` dà `null`.
- Le modifiche incrementali rovinano la copia del server. Misurato: dopo la sostituzione di `1` con `2` in `"è"; x = 1;`, il server tiene `"è"; x =21;`. Con il documento intero, il server tiene il testo giusto.
- **Proposta:** il client manda sempre il documento intero. Converte le posizioni da UTF-16 a byte nelle richieste, e da byte a UTF-16 nelle risposte. La conversione sta nel frontend, che ha il testo dei modelli Monaco.
- Una correzione del quark a monte non basta da sola, perché non controlliamo la versione che l'utente installa.

### 6. I limiti di UDP

- macOS manda al massimo 9216 byte per datagramma (`net.inet.udp.maxdgram`). Misurato: 9217 byte falliscono con `EMSGSIZE`. Rust deve dividere i messaggi del frontend, e le sonde usano 8000 byte. Misurato: un documento di 200 KB arriva, e l'hover sulla sua ultima riga risponde, in 25 ms.
- sclang divide le sue risposte in datagrammi da 6000 byte: i 73 KB del completamento sono 13 datagrammi.
- Su 127.0.0.1 non ho visto perdite. Se un datagramma verso sclang si perde, il parser del quark non si riprende. Dopo un JSON non valido, il parser non svuota il suo buffer (lettura di `prParseMessage`, non provato).
- **Proposta:** Rust allarga il buffer di ricezione. Il suo parser si riallinea sull'intestazione `Content-Length` successiva.

### 7. Una porta occupata chiude tutti gli scsynth

- Se non riesce ad aprire la sua porta, `LSPConnection:start` chiama `Server.killAll`. `Server.killAll` chiude ogni scsynth del computer, anche quello della SC IDE (lettura del codice, non provato).
- Le porte di default sono fisse: due istanze dell'app, o VS Code con l'estensione SuperCollider, si scontrano.
- **Proposta:** Rust sceglie due porte libere, come fa già per `-u`.

### 8. Una ricompilazione fa ricominciare la sessione da zero

- Misurato con `0x18`: sclang scrive di nuovo `***LSP READY***` dopo 0,14 s, senza errori di porta.
- Fino a un nuovo `initialize`, il ponte non manda `ready`, e le richieste LSP non ricevono nessuna risposta.
- Dopo il nuovo `initialize`, i documenti aperti prima sono persi (`DoesNotUnderstandError`) finché il client non li riapre.
- **Proposta:** Rust manda `initialize` a ogni `***LSP READY***`. Trattiene i messaggi del frontend finché la sessione non è pronta, poi avvisa il frontend, che riapre i suoi documenti. Dopo un timeout, Rust risponde con un errore alle richieste rimaste senza risposta.

### 9. Richieste da sclang senza risposta

- sclang chiede `workspace/configuration` all'avvio, e `window/showDocument` quando il codice chiama `Document.open`. Il quark aspetta la risposta per sempre.
- **Proposta:** Rust risponde da solo, con `null` per ogni impostazione e `{ "success": false }` a `showDocument`, finché l'editor non apre file.

### 10. Errori nella post window

- Ogni metodo che fallisce scrive nella post window un backtrace di una decina di righe. L'ho misurato con i documenti mancanti del problema 1 e con il completamento senza `context`. Anche `***LSP READY***` finisce nella post window.
- Un client che chiama tutti i metodi dichiarati, come monaco-languageclient, produce questi backtrace, per esempio con la selezione intelligente (`selectionRange`).
- **Proposta:** Rust toglie dalle capacità che dà al frontend `selectionRangeProvider` e la formattazione, e mette `textDocumentSync.change` a 1, cioè documento intero (problema 5).

### 11. monaco-languageclient sostituisce la base dell'editor

- monaco-languageclient 11 si basa su `@codingame/monaco-vscode-api`. `monaco-editor` diventa `@codingame/monaco-vscode-editor-api` 37.6 con un alias in `overrides` di `package.json`. La 37.6 corrisponde a monaco-editor 0.57.0, e oggi usiamo la 0.58.0.
- Misurato con `npm install --package-lock-only` e la regola dei 7 giorni: l'albero si risolve, con 68 pacchetti, 42 dei quali sono `@codingame/*`.
- Le API di VS Code partono una volta per pagina, prima del primo editor (`MonacoVscodeApiWrapper.start()`). La guida propone `@typefox/monaco-editor-react` al posto di `@monaco-editor/react`.
- La libreria ha due modi:
  - "extended" usa i servizi TextMate e i temi di VS Code, e spegne Monarch e le funzioni di `monaco.languages`. Shiki e `@shikijs/monaco` escono: la grammatica di SuperCollider diventa un'estensione VS Code, e github-dark un tema VS Code.
  - "classic" tiene le API di Monaco. Non ho provato se Shiki funziona in questo modo.
- La guida parla di Vite in generale, e noi usiamo Vite 8. Non provato.
- Il trasporto si può scrivere senza un server WebSocket. Un `LanguageClientConnectionRealization` restituisce un `MessageTransports` qualsiasi, quindi anche uno sopra i comandi Tauri.
- Con monaco-languageclient restano comunque i problemi da 2 a 10 in Rust. La conversione delle posizioni del problema 5 va in un middleware per ogni funzione, o nel trasporto, che vede il JSON grezzo.

## Architettura proposta

```
Monaco (webview) <-- comando e canale Tauri --> core Rust (src-tauri/src/lsp.rs) <-- UDP --> sclang con LanguageServer
```

Il core Rust tiene la sessione LSP:

- Avvia sclang con `SCLANG_LSP_ENABLE`, due porte libere e la cartella del problema 1.
- A ogni `***LSP READY***` manda `initialize` e `initialized`, e salva il risultato con le capacità corrette del problema 10.
- Risponde alle richieste di sclang (problema 9).
- Inoltra i messaggi del frontend con un comando `lsp_send`, tranne `initialize`, `initialized`, `shutdown` ed `exit`.
- Manda al frontend i messaggi di sclang e l'evento "sessione pronta" su un canale, come fa `attach`.
- Divide e ricompone i datagrammi (problema 6), con un timeout per ogni richiesta (problema 8).

Il frontend:

- Tiene un documento LSP per ogni modello Monaco, e lo manda intero a ogni modifica.
- Converte le posizioni (problema 5).
- Riapre i documenti a ogni "sessione pronta".
- Mostra le funzioni scelte in D3, con la libreria scelta in D1.

## Decisioni da prendere

### D1. Il client nel frontend

- **A. monaco-languageclient,** come da richiesta. `vscode-languageclient` collega tutte le funzioni LSP, anche per altri language server in futuro. Il costo è il problema 11, cioè una nuova base per l'editor, più la conversione delle posizioni in un middleware.
- **B. Provider Monaco scritti da noi.** Un modulo `src/lsp.ts` manda le richieste tramite Rust e converte le posizioni. Ogni funzione è un provider di `monaco.languages`, come `registerCompletionItemProvider` o `registerHoverProvider`, di 20–40 righe. Restano monaco-editor 0.58, `@monaco-editor/react` e Shiki, e l'unica dipendenza nuova sono i tipi LSP (D7). Il costo è un provider per funzione, da mantenere noi.
- **Raccomando B.** Il quark espone una decina di funzioni, e alcune non funzionano. B copre l'uso reale senza cambiare la base dell'editor. La parte Rust è la stessa per A e per B, quindi si può passare ad A in seguito.
- Se scegli A, il passo 3 comincia con una prova isolata: modo classic, Vite 8, Shiki, Cmd+Invio e Cmd+. con `addAction`. Se la prova fallisce, si torna a B.

### D2. Come arriva il quark

- **a. Lo installa l'utente,** con `Quarks.install("LanguageServer")`. Rust cerca la cartella in `downloaded-quarks`, oppure nel percorso `languageServerPath` di `config.json`. Se non la trova, avvia sclang senza language server e lo scrive nella post window.
- **b. Una copia fissata nel repository,** come `quarks/ipc`. Se l'utente ha anche il quark installato, ogni classe del quark è definita due volte. sclang rifiuta le classi doppie, e la libreria non compila (comportamento noto di sclang, non provato qui). La copia deve portare anche Log, UnitTest2 e Deferred.
- **Raccomando a.**

### D3. Quali funzioni

| Funzione | Dove si vede in Monaco | Proposta |
| --- | --- | --- |
| completamento | elenco dopo `.`, `(` e `~`, e con Ctrl+Spazio | sì |
| hover | riquadro al passaggio del mouse | sì |
| firma dei metodi | riquadro dentro le parentesi | sì |
| definizione, dichiarazione, implementazione | F12, Cmd+clic, anteprima | sì, con D4 |
| riferimenti | Shift+F12, anteprima | sì, con D4 |
| simboli del documento | Cmd+Shift+O | sì, costa poco, ma il quark dà solo nomi come `[block 0]` |
| pieghe | margine dell'editor | sì, costa poco, anche se Monaco piega già per rientro |
| lenti sopra le regioni | una riga sopra ogni `( )` | D6 |
| stato di scsynth | barra di stato | in un'iterazione successiva |
| simboli di tutto il workspace | Monaco da solo non ha un'interfaccia | no |
| `executeCommand`, `evaluateSelection`, `documentation/search` | | no: ci sono già il ponte e la valutazione, e l'help non ha ancora una finestra |
| formattazione, selezione intelligente | | no: nel quark non funzionano |

### D4. Le definizioni in altri file

- Le definizioni portano nei file della libreria di classi, come `Osc.sc`, e dei quark. Oggi l'editor ha un solo documento e non apre file.
- **Proposta:** un'anteprima in sola lettura (peek) dentro l'editor. Rust legge il file con un nuovo comando, limitato ai file `.sc`, e il frontend ne fa un modello Monaco in sola lettura. Un file aperto in una scheda deve aspettare le schede e "apri e salva".

### D5. La valutazione

- Il quark ha la sua valutazione, `textDocument/evaluateSelection`, nell'ambiente del documento.
- **Proposta:** Cmd+Invio resta com'è, su stdin e sul ponte. Il quark serve solo per le funzioni dell'editor.

### D6. Le lenti sopra le regioni

- Il quark mette una lente sopra ogni regione `( )`, con il comando `supercollider.evaluateSelection` dell'estensione VS Code.
- **Proposta:** sì, con una lente che valuta la regione come Cmd+Invio.

### D7. I tipi dei messaggi LSP

- In iterazione 2, `tsc` controlla contro `protocol.ts` i messaggi che i test registrano. Lo stesso controllo serve per LSP.
- **Proposta:** i tipi di `vscode-languageserver-protocol`. Sono i tipi della specifica, e con A arrivano comunque. Con B sono una dipendenza di soli tipi. L'alternativa è un sottoinsieme scritto a mano in `protocol.ts`.

## Passi

I passi sono provvisori, finché le decisioni non sono prese. Un commit per passo su `feat/lsp`.

0. Il branch e questo piano, aggiornato con le decisioni.
1. La sessione LSP in Rust, in `src-tauri/src/lsp.rs`:
   - i problemi 1, 2, 3, 4 e da 6 a 10
   - il comando `lsp_send` e il canale verso il frontend
   - i test unitari, con un finto sclang su UDP.
2. I test d'integrazione con lo sclang vero, con `#[ignore]` come in `bridge_tests.rs`:
   - un test per ogni metodo scelto in D3
   - la ricompilazione, il secondo `initialize`, `shutdown` ed `exit` filtrati
   - una riga con caratteri non ASCII e un documento di 200 KB
   - il controllo con `tsc` dei messaggi registrati (D7).
3. Il client nel frontend, secondo D1: sincronizzazione a documento intero, conversione delle posizioni, riapertura dopo "sessione pronta". I test usano `node --test`.
4. Le funzioni di D3, ognuna con i suoi test, poi l'anteprima delle definizioni (D4) e le lenti (D6).
5. `CLAUDE.md`, `SKILL.md` e la prova nell'app vera. Poi push e PR verso `main`. Prima del merge mi fermo e chiedo conferma.

## Verifica

- `cargo test`, `npm run test:bridge`, `npm test` e `npm run build` passano.
- Nell'app vera, con il driver della skill:
  - il completamento dopo `SinOsc.`, l'hover su `SinOsc` e la firma dentro `ar(`
  - l'anteprima della definizione di `SinOsc`
  - le stesse funzioni su una riga con caratteri accentati
  - una ricompilazione, poi una ricarica della webview, senza un secondo avvio di `startup.scd`.

## Fuori da questa iterazione

- Le schede, e "apri e salva".
- La finestra dell'help.
- I simboli di tutto il workspace e i comandi del server (`executeCommand`).
- La diagnostica, che il quark non fornisce.
