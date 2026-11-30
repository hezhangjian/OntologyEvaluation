import path from "node:path";
import { createHttpApp } from "./http/app";
import { ROOT } from "./lib/paths";

const port = Number(process.env.PORT ?? 15052);
const host = process.env.HOST ?? "127.0.0.1";
const portalDir = process.argv.includes("--serve-portal") ? path.join(ROOT, "portal", "dist") : undefined;

try {
  const app = await createHttpApp({ portalDir, logger: true });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void app.close().catch(error => {
      app.log.error(error);
      process.exitCode = 1;
    }));
  }
  const address = await app.listen({ port, host });
  console.log(`OntologyEvaluation listening at ${address}`);
} catch (error) {
  console.error("Cannot start OntologyEvaluation HTTP API (run pnpm build before pnpm start)", error);
  process.exitCode = 1;
}
