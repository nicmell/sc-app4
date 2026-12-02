(
    available: { |reply| reply.value(TauriLSP.available) },
    start: { |reply, params| reply.value(TauriLSP.start(TauriIPC.param(params, "capabilities"))) },
    message: { |reply, params| TauriLSP.receive(TauriIPC.param(params, "message").asString); reply.value(nil) }
)
