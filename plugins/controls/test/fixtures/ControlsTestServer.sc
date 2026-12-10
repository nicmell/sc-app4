// With SC_APP_TEST_SERVER_PORT, Server.default is this server on that port, before the StartUp function of
// ControlsSine boots it. It has no inputs and no outputs, so the tests and the flows of run-sc-app make no sound, and
// keep port 57110 free. sclang runs startup.scd after initClass, and a startup.scd can set the busses of s: so the boot
// sets them again.
ControlsTestServer : Server {
    classvar <server;

    *initClass {
        var port = "SC_APP_TEST_SERVER_PORT".getenv;
        port !? {
            server = this.new(\controlsTest, NetAddr("127.0.0.1", port.asInteger));
            Server.default = server;
        };
    }

    boot { |startAliveThread = true, recover = false, onFailure|
        options.numInputBusChannels = 0;
        options.numOutputBusChannels = 0;
        ^super.boot(startAliveThread, recover, onFailure)
    }
}
