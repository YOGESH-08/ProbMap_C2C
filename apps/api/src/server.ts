import { closeConnections, createApp } from "./app.ts";
import { config } from "./config.ts";
import { log } from "./lib/log.ts";

const server = createApp().listen(config.PORT, () => log.info({ port: config.PORT }, "api listening"));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    log.info({ signal }, "draining");
    server.close(async () => {
      await closeConnections();
      process.exit(0);
    });
    // Event streams never end by themselves, so give ordinary requests a moment and then cut them.
    setTimeout(() => server.closeAllConnections(), 3000).unref();
  });
}
