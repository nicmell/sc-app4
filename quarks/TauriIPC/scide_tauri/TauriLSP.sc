// The LanguageServer quark behind the bridge: its messages travel as lsp.message requests and lsp
// notifications, without UDP ports. Its classes appear only inside these methods, so this quark
// compiles without LanguageServer.
TauriLSP {
    classvar connection, capabilities;

    *available { ^\LSPConnection.asClass.notNil }

    // Registers the providers for the client's capabilities and returns the server's. Later calls
    // return the same capabilities.
    *start { |clientCapabilities|
        if (connection.notNil) { ^capabilities };
        if (this.available.not) { TauriIPCError(-32000, "the LanguageServer quark is not installed").throw };
        connection = LSPConnection([\inPort -> 0, \outPort -> 0]);
        // Without start, socket stays nil: LSPConnection sends every message with socket.sendRaw.
        connection.instVarPut(\socket, TauriLSPSocket.new);
        capabilities = ();
        InitializeProvider(connection, ()).addProviders(clientCapabilities, capabilities);
        capabilities.keys.asArray.do { |key|
            if (#["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider"]
                .includesEqual(key.asString)) { capabilities.removeAt(key) }
        };
        ^capabilities
    }

    *receive { |message|
        connection ?? { TauriIPCError(-32000, "the language server has not started").throw };
        connection.prOnReceived(nil, nil, "Content-Length: %\r\n\r\n%".format(message.size, message));
    }
}

// Stands in for the UDP socket of LSPConnection: it joins the pieces of each message, at most
// 6000 characters each, and sends the message to the app as an lsp notification.
TauriLSPSocket {
    var buffer = "";

    sendRaw { |piece|
        var header, start, length, message;
        buffer = buffer ++ piece;
        while { (header = buffer.find("\r\n\r\n")).notNil } {
            length = buffer.copyRange("Content-Length: ".size, header - 1).asInteger;
            start = header + 4;
            if (buffer.size < (start + length)) { ^this };
            message = buffer.copyRange(start, start + length - 1);
            if (message.last == Char.nl) { message = message.drop(-1) };
            TauriIPC.notify(\lsp, (message: message));
            buffer = buffer.copyToEnd(start + length);
        }
    }
}
