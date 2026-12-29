// Serves the built web version (dist-web) to phones on the same network:
// `npm run phone`. HTTPS, because browsers only allow encryption, storage
// locks and the microphone there; the certificate is made here, so the phone
// warns about it once. Port 443, as some servers refuse sign-in to others.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import { preview } from "vite";

const addresses = Object.values(networkInterfaces()).flat()
  .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
  .map((a) => a.address);
const port = Number(process.env.PORT ?? 443);

// One certificate per set of addresses. The key stays out of the project.
const directory = join(homedir(), ".hyper-certs");
const name = join(directory, "phone-" + addresses.join("_"));
if (!existsSync(name + ".pem")) {
  mkdirSync(directory, { recursive: true });
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "397", "-subj", "/CN=Hyper on this network",
    "-addext", "subjectAltName=" + [...addresses.map((a) => "IP:" + a), "DNS:localhost"].join(","),
    "-addext", "extendedKeyUsage=serverAuth",
    "-keyout", name + "-key.pem", "-out", name + ".pem",
  ], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1", MSYS2_ARG_CONV_EXCL: "*" } });
}

// The live site's security headers, so what works here works there.
const headers = Object.fromEntries(
  readFileSync("web-public/_headers", "utf8").split(/\r?\n(?=\/)/)[0].split(/\r?\n/).slice(1)
    .filter((l) => l.includes(":")).map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]),
);

await preview({
  mode: "web",
  preview: {
    host: "0.0.0.0",
    port,
    strictPort: true,
    headers,
    https: { cert: readFileSync(name + ".pem"), key: readFileSync(name + "-key.pem") },
  },
});
for (const a of addresses) console.log(`On your phone: https://${a}${port === 443 ? "" : ":" + port}/`);
