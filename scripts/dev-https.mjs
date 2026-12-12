import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

// Keep the private key outside Vite's project root.
const directory = join(homedir(), ".hyper-certs");
const server = await createServer({
  mode: "web",
  server: {
    host: "localhost",
    port: 1422,
    https: {
      cert: readFileSync(join(directory, "localhost.pem")),
      key: readFileSync(join(directory, "localhost-key.pem")),
    },
  },
});
await server.listen();
server.printUrls();
