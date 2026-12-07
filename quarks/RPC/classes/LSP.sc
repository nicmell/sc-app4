// The LanguageServer quark behind the channel of a bridge: sclang dials the bridge, and the quark writes its
// messages on that TCP connection. Its classes appear only after the checks of start, so this quark compiles
// without LanguageServer.
LSP {
    classvar connection, socket;

    // Whether the language server can run: it needs the LanguageServer quark, and an IDE with LSPDocument.
    *available { ^\LSPConnection.asClass.notNil and: { \LSPDocument.asClass.notNil } }

    // Dials the bridge at port, and registers the providers for the client's capabilities. Later calls do nothing. A
    // recompile closes the connection, in NetAddr.disconnectAll, and the next call dials again.
    *start { |clientCapabilities, port|
        if (connection.notNil) { ^this };
        if (\LSPConnection.asClass.isNil) {
            RPCError(-32000, "the LanguageServer quark is not installed").throw
        };
        if (\LSPDocument.asClass.isNil) {
            RPCError(-32000, "the language server needs an IDE with LSPDocument, such as sclang -i rpc").throw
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
        // With SCLANG_LSP_ENABLE, another client owns the quark, and its providers also answer this connection: docs/rpc.md.
        if (LSPConnection.enabled.not) { InitializeProvider(connection, ()).addProviders(clientCapabilities, ()) };
    }

    // Hands a message of the client, which arrives as a blob, to the language server.
    *prReceive { |blob|
        var text = String.newClear(blob.size);
        blob.do { |byte, i| text[i] = byte.asAscii };
        connection.prOnReceived(nil, nil, "Content-Length: %\r\n\r\n%".format(text.size, text));
    }
}
