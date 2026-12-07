import {definePlugin} from "sclang-rpc-bridge/plugin";

export default definePlugin({
    id: "example",
    main: "main.scd",
    contributions: [
        {
            id: "example.slider",
            slot: "panel",
            title: "Example",
            component: "./src/Slider.tsx"
        }
    ],
    bridge: {
        sclang: "127.0.0.1:57120",
        port: 57131
    },
});
