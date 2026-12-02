(
    setCurrent: { |reply, params|
        Document.current = Document.findByQUuid(TauriIPC.param(params, "uri"));
        reply.value((uri: Document.current.quuid))
    }
)
