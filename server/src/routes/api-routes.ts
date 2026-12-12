import type {
  CreateDatasetQuestionReq,
  CreateDatasetReq,
  CreateEvaluationReq,
  CreatePlatformReq,
  CreateReportReq,
  SubmitEvaluationAnswersReq,
  UpdateDatasetReq,
  UpdatePlatformReq,
} from "@ontology-evaluation/api/types";
import type { FastifyInstance } from "fastify";
import { ApiHttpError, parsePagination } from "../lib/errors.js";
import {
  createDataset,
  createDatasetQuestion,
  deleteDataset,
  deleteDatasetFile,
  deleteDatasetQuestion,
  getDataset,
  getDatasetFileBinary,
  importDatasetQuestionsFromFile,
  listDatasets,
  updateDataset,
  uploadDatasetFile,
} from "../services/datasets-service.js";
import {
  createEvaluation,
  deleteEvaluation,
  getEvaluation,
  getEvaluationPackage,
  listEvaluations,
  runEvaluation,
  submitEvaluationAnswers,
  uploadEvaluationResults,
} from "../services/evaluations-service.js";
import {
  createPlatform,
  deletePlatform,
  getPlatform,
  listPlatforms,
  testPlatformConnection,
  updatePlatform,
} from "../services/platforms-service.js";
import {
  createDirectReport,
  deleteReport,
  getReport,
  listReports,
  regradeReport,
} from "../services/reports-service.js";
import {
  parseJsonObject,
  parseMultipartRequest,
  requirePathId,
  resolveServerOrigin,
  sendFileDownload,
  sendHttpError,
} from "./http-helpers.js";

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  // Datasets
  app.get("/api/v1/datasets", async (req, reply) => {
    try {
      const { limit, offset } = parsePagination(
        (req.query as Record<string, unknown>) ?? {},
      );
      return reply.send(listDatasets(limit, offset));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/datasets", async (req, reply) => {
    try {
      const body = parseJsonObject<CreateDatasetReq>(req);
      return reply.code(201).send(createDataset(body));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.get("/api/v1/datasets/:datasetId", async (req, reply) => {
    try {
      const { datasetId } = req.params as { datasetId: string };
      return reply.send(getDataset(requirePathId(datasetId, "datasetId")));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.patch("/api/v1/datasets/:datasetId", async (req, reply) => {
    try {
      const { datasetId } = req.params as { datasetId: string };
      const body = parseJsonObject<UpdateDatasetReq>(req);
      return reply.send(
        updateDataset(requirePathId(datasetId, "datasetId"), body),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.delete("/api/v1/datasets/:datasetId", async (req, reply) => {
    try {
      const { datasetId } = req.params as { datasetId: string };
      deleteDataset(requirePathId(datasetId, "datasetId"));
      return reply.code(204).send();
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/datasets/:datasetId/files", async (req, reply) => {
    try {
      const { datasetId } = req.params as { datasetId: string };
      const id = requirePathId(datasetId, "datasetId");
      const { files } = await parseMultipartRequest(req);
      const uploaded = files.file?.[0];
      if (!uploaded) {
        throw new ApiHttpError(400, "Multipart field 'file' is required.");
      }
      return reply.code(201).send(uploadDatasetFile(id, uploaded));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.get("/api/v1/datasets/:datasetId/files/:fileId", async (req, reply) => {
    try {
      const { datasetId, fileId } = req.params as {
        datasetId: string;
        fileId: string;
      };
      const file = getDatasetFileBinary(
        requirePathId(datasetId, "datasetId"),
        requirePathId(fileId, "fileId"),
      );
      return sendFileDownload(reply, file);
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.delete("/api/v1/datasets/:datasetId/files/:fileId", async (req, reply) => {
    try {
      const { datasetId, fileId } = req.params as {
        datasetId: string;
        fileId: string;
      };
      deleteDatasetFile(
        requirePathId(datasetId, "datasetId"),
        requirePathId(fileId, "fileId"),
      );
      return reply.code(204).send();
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/datasets/:datasetId/question-imports", async (req, reply) => {
    try {
      const { datasetId } = req.params as { datasetId: string };
      const id = requirePathId(datasetId, "datasetId");
      const { files, fields } = await parseMultipartRequest(req);
      const uploaded = files.file?.[0];
      if (!uploaded) {
        throw new ApiHttpError(400, "Multipart field 'file' is required.");
      }
      const mode = fields.mode === "append" ? "append" : "replace";
      return reply.send(
        importDatasetQuestionsFromFile(id, uploaded.filename, uploaded.content, mode),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/datasets/:datasetId/questions", async (req, reply) => {
    try {
      const { datasetId } = req.params as { datasetId: string };
      const body = parseJsonObject<CreateDatasetQuestionReq>(req);
      return reply
        .code(201)
        .send(createDatasetQuestion(requirePathId(datasetId, "datasetId"), body));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.delete(
    "/api/v1/datasets/:datasetId/questions/:questionId",
    async (req, reply) => {
      try {
        const { datasetId, questionId } = req.params as {
          datasetId: string;
          questionId: string;
        };
        deleteDatasetQuestion(
          requirePathId(datasetId, "datasetId"),
          requirePathId(questionId, "questionId"),
        );
        return reply.code(204).send();
      } catch (err) {
        return sendHttpError(err, reply);
      }
    },
  );

  // Platforms
  app.get("/api/v1/platforms", async (req, reply) => {
    try {
      const { limit, offset } = parsePagination(
        (req.query as Record<string, unknown>) ?? {},
      );
      return reply.send(listPlatforms(limit, offset));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/platforms", async (req, reply) => {
    try {
      const body = parseJsonObject<CreatePlatformReq>(req);
      return reply.code(201).send(createPlatform(body));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.get("/api/v1/platforms/:platformId", async (req, reply) => {
    try {
      const { platformId } = req.params as { platformId: string };
      return reply.send(getPlatform(requirePathId(platformId, "platformId")));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.patch("/api/v1/platforms/:platformId", async (req, reply) => {
    try {
      const { platformId } = req.params as { platformId: string };
      const body = parseJsonObject<UpdatePlatformReq>(req);
      return reply.send(
        updatePlatform(requirePathId(platformId, "platformId"), body),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.delete("/api/v1/platforms/:platformId", async (req, reply) => {
    try {
      const { platformId } = req.params as { platformId: string };
      deletePlatform(requirePathId(platformId, "platformId"));
      return reply.code(204).send();
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/platforms/:platformId/connections", async (req, reply) => {
    try {
      const { platformId } = req.params as { platformId: string };
      const result = await testPlatformConnection(
        requirePathId(platformId, "platformId"),
      );
      return reply.send(result);
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  // Evaluations
  app.get("/api/v1/evaluations", async (req, reply) => {
    try {
      const { limit, offset } = parsePagination(
        (req.query as Record<string, unknown>) ?? {},
      );
      return reply.send(listEvaluations(limit, offset));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/evaluations", async (req, reply) => {
    try {
      const body = parseJsonObject<CreateEvaluationReq>(req);
      const created = await createEvaluation(body, resolveServerOrigin(req));
      return reply.code(201).send(created);
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.get("/api/v1/evaluations/:evaluationId", async (req, reply) => {
    try {
      const { evaluationId } = req.params as { evaluationId: string };
      return reply.send(
        getEvaluation(requirePathId(evaluationId, "evaluationId")),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.delete("/api/v1/evaluations/:evaluationId", async (req, reply) => {
    try {
      const { evaluationId } = req.params as { evaluationId: string };
      deleteEvaluation(requirePathId(evaluationId, "evaluationId"));
      return reply.code(204).send();
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/evaluations/:evaluationId/runs", async (req, reply) => {
    try {
      const { evaluationId } = req.params as { evaluationId: string };
      return reply.send(
        runEvaluation(
          requirePathId(evaluationId, "evaluationId"),
          resolveServerOrigin(req),
        ),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.get("/api/v1/evaluations/:evaluationId/packages", async (req, reply) => {
    try {
      const { evaluationId } = req.params as { evaluationId: string };
      return reply.send(
        getEvaluationPackage(
          requirePathId(evaluationId, "evaluationId"),
          resolveServerOrigin(req),
        ),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post(
    "/api/v1/evaluations/:evaluationId/submissions",
    async (req, reply) => {
      try {
        const { evaluationId } = req.params as { evaluationId: string };
        const body = parseJsonObject<SubmitEvaluationAnswersReq>(req);
        return reply.send(
          await submitEvaluationAnswers(
            requirePathId(evaluationId, "evaluationId"),
            body,
          ),
        );
      } catch (err) {
        return sendHttpError(err, reply);
      }
    },
  );

  app.post("/api/v1/evaluations/:evaluationId/uploads", async (req, reply) => {
    try {
      const { evaluationId } = req.params as { evaluationId: string };
      const id = requirePathId(evaluationId, "evaluationId");
      const { files } = await parseMultipartRequest(req);
      return reply.send(
        await uploadEvaluationResults(id, {
          combinedFile: files.combinedFile?.[0],
          beforeFile: files.beforeFile?.[0],
          afterFile: files.afterFile?.[0],
        }),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  // Reports
  app.get("/api/v1/reports", async (req, reply) => {
    try {
      const { limit, offset } = parsePagination(
        (req.query as Record<string, unknown>) ?? {},
      );
      return reply.send(listReports(limit, offset));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/reports", async (req, reply) => {
    try {
      const body = parseJsonObject<CreateReportReq>(req);
      return reply.code(201).send(await createDirectReport(body));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.get("/api/v1/reports/:reportId", async (req, reply) => {
    try {
      const { reportId } = req.params as { reportId: string };
      return reply.send(getReport(requirePathId(reportId, "reportId")));
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.delete("/api/v1/reports/:reportId", async (req, reply) => {
    try {
      const { reportId } = req.params as { reportId: string };
      deleteReport(requirePathId(reportId, "reportId"));
      return reply.code(204).send();
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });

  app.post("/api/v1/reports/:reportId/regrades", async (req, reply) => {
    try {
      const { reportId } = req.params as { reportId: string };
      return reply.send(
        await regradeReport(requirePathId(reportId, "reportId")),
      );
    } catch (err) {
      return sendHttpError(err, reply);
    }
  });
}
