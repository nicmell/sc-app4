# sc-app documentation

sc-app is a Tauri 2 IDE for SuperCollider. Its window shows an editor of sclang on the left, and the components of its plugins on the right. A plugin is a frontend of its own, which the app loads as a library from its plugins folder, and which you develop in a browser.

Read the pages in this order:

1. [Architecture](architecture.md): the parts of the project and how they connect.
2. [The app](app.md): the Tauri process, its configuration and the page of its window.
3. [Plugins](plugins.md): the contract between the app and a plugin, and how to write a plugin.
4. [The bridge](bridge.md): the contract of the bridge between a WebSocket client and sclang.
5. [The RPC](rpc.md): the protocol between a client and the RPC quark in sclang.
6. [Development](development.md): the workflows, the ports, the tests and the builds.
