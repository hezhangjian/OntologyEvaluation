import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

export const workspace = new URL("../", import.meta.url);

export function smokeEnvironment(dataRoot) {
  return {
    PATH: path.dirname(process.execPath) + ":/usr/bin:/bin",
    TMPDIR: os.tmpdir(),
    ONTOLOGY_DATA_ROOT: dataRoot,
    HOST: "127.0.0.1",
    PORT: "0",
    NODE_ENV: "production",
  };
}

export function startSmokeServer(env) {
  const child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts", "--serve-portal"], {
    cwd: workspace, env, stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = new Promise(resolve => child.once("close", resolve));
  let timer;
  const ready = new Promise((resolve, reject) => {
    let output = "";
    timer = setTimeout(() => reject(new Error("Timed out starting private smoke server; run pnpm build first")), 30_000);
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`Private server stopped (${code ?? signal})`)));
    child.stdout.on("data", chunk => {
      output += chunk;
      const base = /OntologyEvaluation listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (base) resolve(base);
      output = output.slice(-1024);
    });
  }).finally(() => clearTimeout(timer));
  return { ready, async stop() { child.kill("SIGTERM"); await stopped; } };
}
