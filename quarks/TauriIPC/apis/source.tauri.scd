(
    read: { |reply, params|
        var path = TauriIPC.param(params, "path").asString;
        if (PathName(path).isAbsolutePath.not or: { path.endsWith(".sc").not }) {
            TauriIPCError(-32602, path ++ ": source.read reads only .sc files with an absolute path").throw
        };
        if (File.exists(path).not) { TauriIPCError(-32002, path ++ ": no such file").throw };
        reply.value(File.readAllString(path))
    }
)
