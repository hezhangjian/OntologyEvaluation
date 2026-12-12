import type { FastifyReply, FastifyRequest } from "fastify";
import { ApiHttpError } from "../lib/errors.js";

export const MAX_BODY_BYTES = 50 * 1024 * 1024;

export interface UploadedPart {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export function requirePathId(raw: unknown, name: string): string {
  if (typeof raw !== "string") {
    throw new ApiHttpError(400, `Path parameter '${name}' is required.`);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32) {
    throw new ApiHttpError(
      400,
      `Path parameter '${name}' must be between 1 and 32 characters.`,
    );
  }
  return trimmed;
}

export function parseJsonObject<T>(req: FastifyRequest): T {
  const raw = req.body;
  if (raw === undefined || raw === null) {
    throw new ApiHttpError(400, "JSON request body is required.");
  }
  let parsed: unknown = raw;
  if (Buffer.isBuffer(raw)) {
    try {
      parsed = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
    } catch {
      throw new ApiHttpError(400, "Request body is not valid JSON.");
    }
  } else if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ApiHttpError(400, "Request body is not valid JSON.");
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiHttpError(400, "Request body must be a JSON object.");
  }
  return parsed as T;
}

export async function parseMultipartRequest(req: FastifyRequest): Promise<{
  files: Record<string, UploadedPart[]>;
  fields: Record<string, string>;
}> {
  const contentType = req.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw new ApiHttpError(400, "Expected multipart/form-data request.");
  }
  if (!Buffer.isBuffer(req.body)) {
    throw new ApiHttpError(400, "Empty multipart request body.");
  }

  const webReq = new Request("http://localhost/upload", {
    method: "POST",
    headers: { "content-type": contentType },
    body: new Uint8Array(req.body),
  });

  let formData: FormData;
  try {
    formData = await webReq.formData();
  } catch {
    throw new ApiHttpError(400, "Failed to parse multipart/form-data payload.");
  }

  const files: Record<string, UploadedPart[]> = {};
  const fields: Record<string, string> = {};

  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") {
      fields[key] = value;
    } else {
      const buf = Buffer.from(await value.arrayBuffer());
      const list = files[key] ?? [];
      list.push({
        filename: value.name || "upload.dat",
        mimeType: value.type || "application/octet-stream",
        content: buf,
      });
      files[key] = list;
    }
  }

  return { files, fields };
}

export function resolveServerOrigin(req: FastifyRequest): string {
  const envUrl = process.env.OE_SERVER_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, "");
  }
  const proto =
    typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"].split(",")[0].trim()
      : "http";
  const host = req.headers.host || "127.0.0.1:15052";
  // When requests come via Vite proxy with host localhost:15051, point direct API callbacks to backend 15052
  if (host.endsWith(":15051")) {
    return `${proto}://127.0.0.1:15052`;
  }
  return `${proto}://${host}`;
}

export function sendFileDownload(
  reply: FastifyReply,
  file: { filename: string; mimeType: string; content: Buffer },
) {
  const asciiSafe = file.filename
    .replace(/[^\x20-\x7E]+/g, "_")
    .replace(/["\\]/g, "_");
  const utf8Encoded = encodeURIComponent(file.filename);
  return reply
    .code(200)
    .header("Content-Type", file.mimeType)
    .header("X-Content-Type-Options", "nosniff")
    .header(
      "Content-Disposition",
      `attachment; filename="${asciiSafe}"; filename*=UTF-8''${utf8Encoded}`,
    )
    .send(file.content);
}

export function sendHttpError(err: unknown, reply: FastifyReply) {
  if (err instanceof ApiHttpError) {
    return reply.code(err.status).send({ code: err.code, error: err.message });
  }
  const message = err instanceof Error ? err.message : "Internal server error.";
  return reply.code(500).send({ code: "INTERNAL_ERROR", error: message });
}
