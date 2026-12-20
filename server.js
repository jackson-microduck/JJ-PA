/** JJ-PA — Render-ready Express server. */

import { createApp } from "./src/app.js";
import { APP_NAME, APP_VERSION, listenPort } from "./src/config.js";

const port = listenPort();
const app = await createApp();

const server = app.listen(port, "0.0.0.0", () => {
  console.log(`${APP_NAME} ${APP_VERSION} listening on 0.0.0.0:${port}`);
});

async function shutdown() {
  const runtime = app.locals.runtime;
  try {
    await runtime?.queue?.stop();
    await runtime?.postgres?.close?.();
  } catch {
    /* ignore */
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
