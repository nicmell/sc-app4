(
    setCurrent: { |reply, params|
        var document = TauriObjects.document(TauriIPC.param(params, "uri"));
        \Document.asClass.current = document;
        reply.value((uri: document.quuid))
    }
)
