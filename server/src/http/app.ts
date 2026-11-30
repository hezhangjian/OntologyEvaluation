import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { registerApi } from "../api";

// Only browser navigation to known portal paths can receive the SPA document.
const portalPage = /^\/(?:cases(?:\/[\w-]+(?:\/compare|\/runs\/[\w-]+)?)?|modeling|platform-comparison|eval-sets|tasks|results|platforms)\/?$/;

export async function createHttpApp({ portalDir, logger = false }: { portalDir?: string; logger?: boolean } = {}) {
  const app = Fastify({ logger, requestTimeout: 60_000 });
  app.register(registerApi);
  if (portalDir) {
    await fs.promises.access(path.join(portalDir, "index.html"));
    app.register(fastifyStatic, { root: portalDir, wildcard: false, index: false, redirect: false });
  }
  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split("?", 1)[0];
    if (portalDir && (request.method === "GET" || request.method === "HEAD") && (pathname === "/" || portalPage.test(pathname))) {
      reply.header("Vary", "Accept");
      const acceptsHtml = request.headers.accept?.split(",").some(value => {
        const [type, ...params] = value.trim().toLowerCase().split(";");
        return type.trim() === "text/html" && !params.some(param => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(param));
      });
      if (acceptsHtml) return reply.header("Cache-Control", "no-cache").sendFile("index.html", { cacheControl: false });
    }
    return reply.code(404).send({ error: "未找到请求的资源" });
  });
  return app;
}
