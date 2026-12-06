(
    available: { |reply| reply.value(LSP.available) },
    start: { |reply, params| reply.value(LSP.start(RPC.param(params, "capabilities"), RPC.param(params, "port").asInteger)) }
)
