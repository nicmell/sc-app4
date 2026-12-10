// With SC_APP_TEST_SERVER_PORT, Server.default is this server on that port, which the harness of the tests boots.
// Why: docs/plugins.md, the files of a plugin.
DisplaysTestServer : Server {
    classvar <server;

    *initClass {
        var port = "SC_APP_TEST_SERVER_PORT".getenv;
        port !? {
            server = this.new(\displaysTest, NetAddr("127.0.0.1", port.asInteger));
            Server.default = server;
        };
    }

    boot { |startAliveThread = true, recover = false, onFailure|
        options.numInputBusChannels = 0;
        options.numOutputBusChannels = 0;
        ^super.boot(startAliveThread, recover, onFailure)
    }
}
