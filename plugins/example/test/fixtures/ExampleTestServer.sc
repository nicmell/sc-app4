// With SC_APP_TEST_SERVER_PORT, Server.default is a server on that port with no inputs and no outputs, before the
// StartUp function of Example boots it. So the tests and the flows of run-sc-app make no sound, and keep port 57110
// free.
ExampleTestServer {
    classvar <server;

    *initClass {
        var port = "SC_APP_TEST_SERVER_PORT".getenv;
        Class.initClassTree(Server);
        port !? {
            server = Server(\exampleTest, NetAddr("127.0.0.1", port.asInteger));
            server.options.numInputBusChannels = 0;
            server.options.numOutputBusChannels = 0;
            Server.default = server;
        };
    }
}
