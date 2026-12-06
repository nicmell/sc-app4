// The LanguageServer quark behind the channel of a bridge: sclang dials the bridge, and the quark writes its
// messages on that TCP connection. Its classes appear only after the checks of start, so this quark compiles
// without LanguageServer.
LSP {
    classvar connection, capabilities, socket;

    // Whether the language server can run: it needs the LanguageServer quark, and the documents of sclang -i rpc,
    // or those of the quark under -i vscode.
    *available { ^\LSPConnection.asClass.notNil and: { \LSPDocument.asClass.notNil } }

    // Dials the bridge at SCLANG_LSP_PORT, else at port, and returns the server's capabilities. Later calls return
    // the same capabilities. A recompile closes the connection, in NetAddr.disconnectAll, and the next call dials
    // again.
    *start { |clientCapabilities, port|
        if (connection.notNil) { ^capabilities };
        if (\LSPConnection.asClass.isNil) { RPCError(-32000, "the LanguageServer quark is not installed").throw };
        if (\LSPDocument.asClass.isNil) {
            RPCError(-32000, "the language server needs sclang -i rpc or sclang -i vscode").throw
        };
        port = "SCLANG_LSP_PORT".getenv !? (_.asInteger) ?? port;
        if (port.isNil) {
            RPCError(-32000, "no port for the language server: the page gives none, and sclang has no SCLANG_LSP_PORT").throw
        };
        socket = NetAddr("127.0.0.1", port);
        try { socket.connect } {
            socket = nil;
            RPCError(-32000, "cannot reach the language server at 127.0.0.1:%".format(port)).throw
        };
        // Cmd+. frees the OSCdefs that are not permanent, and the language server would stop hearing.
        OSCdef(\lsp, { |msg| this.prReceive(msg[1]) }, '/lsp', socket).permanent_(true);
        connection = LSPConnection([\inPort -> 0, \outPort -> 0]);
        // Without start, LSPConnection opens no UDP port, and sends every message with socket.sendRaw.
        connection.instVarPut(\socket, socket);
        capabilities = ();
        // The providers that a client such as VS Code registered also answer this connection: docs/rpc.md.
        if (LSPConnection.providers.keys.any { |method| method != \initialize }) {
            this.prCapabilitiesOfProviders(capabilities)
        } {
            InitializeProvider(connection, ()).addProviders(clientCapabilities, capabilities)
        };
        // What sc-app leaves out: selection ranges, formatting, lenses, and the jumps to other files.
        capabilities.keys.asArray.do { |key|
            if (#["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider",
                "codeLensProvider", "definitionProvider", "declarationProvider", "implementationProvider",
                "referencesProvider"].includesEqual(key.asString)) { capabilities.removeAt(key) }
        };
        // The LSPDocument of the LanguageServer quark applies a ranged edit at a byte offset, so the editor sends
        // the whole text.
        if (\LSPDocumentView.asClass.isNil) {
            capabilities[\textDocumentSync] !? { |sync|
                sync = sync.copy;
                sync[\change] = 1;
                capabilities[\textDocumentSync] = sync
            }
        };
        ^capabilities
    }

    // The capabilities of the providers in the table of LSPConnection, as InitializeProvider:addProviders gives them.
    *prCapabilitiesOfProviders { |capabilities|
        var initialize = InitializeProvider(nil, ());
        LSPConnection.providers.values.asSet.do { |provider|
            provider.serverCapabilityName !? { |name| initialize.addServerCapability(capabilities, name, provider.options) }
        }
    }

    // Hands a message of the client, which arrives as a blob, to the language server.
    *prReceive { |blob|
        var text = String.newClear(blob.size);
        blob.do { |byte, i| text[i] = byte.asAscii };
        connection.prOnReceived(nil, nil, "Content-Length: %\r\n\r\n%".format(text.size, text));
    }
}
