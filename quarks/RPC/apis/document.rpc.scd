(
    setCurrent: { |reply, params|
        var document = Objects.document(RPC.param(params, "uri"));
        \Document.asClass.current = document;
        reply.value((uri: document.quuid))
    }
)
