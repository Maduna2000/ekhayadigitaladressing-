import { run } from "@encore.dev/sdk";
import { createApp } from "./app";
import { env } from "./encore";

const app = createApp();

// Encore binds ENCORE_LISTEN_ADDR, traces each request, and routes the gateway's traffic here.
await run({ fetch: (req: Request) => app.fetch(req, env) });
