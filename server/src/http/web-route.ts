import type { FastifyInstance, HTTPMethods } from "fastify";
import { MAX_DOCUMENT_BYTES } from "../lib/cases";

const JSON_BODY_LIMIT = 3_000_000;
const UPLOAD_BODY_LIMIT = MAX_DOCUMENT_BYTES + 100_000;

type WebHandler<Params> = (request: Request, context: { params: Promise<Params> }) => Response | Promise<Response>;

export function configureRequestBodies(api: FastifyInstance) {
  // Preserve the original bytes for multipart and for the handlers' JSON validation.
  api.removeAllContentTypeParsers();
  api.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
}

export function registerHttpRoute<Params extends Record<string, string>>(
  api: FastifyInstance, method: HTTPMethods, url: string, handle: WebHandler<Params>, { upload = false } = {},
) {
  api.route<{ Params: Params; Body: Buffer | undefined }>({
    method,
    url,
    bodyLimit: upload ? UPLOAD_BODY_LIMIT : JSON_BODY_LIMIT,
    errorHandler(error, request, reply) {
      if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
        return reply.code(413).send({ error: upload ? "文件不能超过 20 MB" : "请求内容过大" });
      }
      const status = error.statusCode;
      if (status && status >= 400 && status < 500) {
        return reply.code(status).send({ error: "请求格式无效" });
      }
      request.log.error(error, "API handler failed");
      return reply.code(500).send({ error: "操作未能完成，请稍后重试" });
    },
    async handler(request, reply) {
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
      const target = new URL("http://localhost");
      const queryStart = request.url.indexOf("?");
      if (queryStart !== -1) target.search = request.url.slice(queryStart);
      target.pathname = url;
      const response = await handle(new Request(target, {
        method: request.method, headers, body: body === undefined ? undefined : new Uint8Array(body),
      }), { params: Promise.resolve(request.params as Params) });
      reply.code(response.status);
      response.headers.forEach((value, name) => reply.header(name, value));
      return response.body ? reply.send(Buffer.from(await response.arrayBuffer())) : reply.send();
    },
  });
}
