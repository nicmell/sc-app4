// The LanguageServer quark behind the Rust bridge of the app: sclang dials the bridge at
// SCLANG_LSP_PORT, and the quark writes its messages on that TCP connection. Its classes appear only
// inside these methods, so this quark compiles without LanguageServer.
LSP {
    classvar connection, capabilities, socket;

    // The TCP port where the bridge of the app waits for sclang, or nil.
    *port { ^"SCLANG_LSP_PORT".getenv !? (_.asInteger) }

    *available { ^\LSPConnection.asClass.notNil and: { this.port.notNil } }

    // Dials the bridge, registers the providers for the client's capabilities, and returns the
    // server's. Later calls return the same capabilities. A recompile closes the connection, in
    // NetAddr.disconnectAll, and the next call dials again.
    *start { |clientCapabilities|
        var port = this.port;
        if (connection.notNil) { ^capabilities };
        if (\LSPConnection.asClass.isNil) { RPCError(-32000, "the LanguageServer quark is not installed").throw };
        if (port.isNil) { RPCError(-32000, "the app gives the language server no port").throw };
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
        InitializeProvider(connection, ()).addProviders(clientCapabilities, capabilities);
        // What sc-app leaves out: selection ranges, formatting, lenses, and the jumps to other files.
        capabilities.keys.asArray.do { |key|
            if (#["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider",
                "codeLensProvider", "definitionProvider", "declarationProvider", "implementationProvider",
                "referencesProvider"].includesEqual(key.asString)) { capabilities.removeAt(key) }
        };
        ^capabilities
    }

    // Hands a message of the client, which arrives as a blob, to the language server.
    *prReceive { |blob|
        var text = String.newClear(blob.size);
        blob.do { |byte, i| text[i] = byte.asAscii };
        connection.prOnReceived(nil, nil, "Content-Length: %\r\n\r\n%".format(text.size, text));
    }
}
