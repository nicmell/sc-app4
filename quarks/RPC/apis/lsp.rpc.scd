(
    available: { |reply| reply.value(LSP.available) },
    start: { |reply, params|
        LSP.start(RPC.param(params, "capabilities"), RPC.param(params, "port").asInteger);
        reply.value(nil)
    }
)
