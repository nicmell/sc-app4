// The LanguageServer quark behind the bridge: its messages travel as lsp.message requests and lsp
// notifications, without UDP ports of its own. Its classes appear only inside these methods, so this
// quark compiles without LanguageServer.
TauriLSP {
    // incoming: the parts of a long message of the client that arrived so far.
    classvar connection, capabilities, incoming = "";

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
        // What sc-app leaves out: selection ranges, formatting, lenses, and the jumps to other files.
        capabilities.keys.asArray.do { |key|
            if (#["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider",
                "codeLensProvider", "definitionProvider", "declarationProvider", "implementationProvider",
                "referencesProvider"].includesEqual(key.asString)) { capabilities.removeAt(key) }
        };
        ^capabilities
    }

    // Hands a message of the client to the language server. The parts of a long message arrive with
    // more true, and the last one without.
    *receive { |message, more = false|
        incoming = incoming ++ message;
        if (more) { ^this };
        message = incoming;
        incoming = "";
        connection ?? { TauriIPCError(-32003, "the language server has not started").throw };
        connection.prOnReceived(nil, nil, "Content-Length: %\r\n\r\n%".format(message.size, message));
    }
}

// Stands in for the UDP socket of LSPConnection: it joins the pieces of each message, at most
// 6000 bytes each, and sends the message to the client in lsp notifications.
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
            this.prSend(message);
            buffer = buffer.copyToEnd(start + length);
        }
    }

    // Sends message in parts of at most 30000 bytes, with more true on all but the last: a datagram
    // holds 65507 bytes, and the escapes of JSON can double a part.
    prSend { |message|
        var start = 0, end;
        while { message.size - start > 30000 } {
            end = start + 30000;
            // A continuation byte of UTF-8, 10xxxxxx, never starts a part.
            while { (message[end].ascii & 0xC0) == 0x80 } { end = end - 1 };
            TauriIPC.notify(\lsp, (message: message.copyRange(start, end - 1), more: true));
            start = end;
        };
        TauriIPC.notify(\lsp, (message: message.copyToEnd(start)));
    }
}
