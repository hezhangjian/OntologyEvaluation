import type { FastifyInstance } from 'fastify';
import { generateId } from '../../shared/errors.js';
import {
  answerAfterModeling,
  answerBeforeModeling,
  buildMockSession,
  type MockFileInput,
  type MockQuestionInput,
  mockSessions,
  pruneMapByTtlAndCap,
  synthesizeMockTurtle,
} from './mock-reasoner.js';

interface MockPayload {
  evaluationId?: string;
  sessionId?: string | null;
  documents?: MockFileInput[];
  files?: MockFileInput[];
  qaCases?: MockQuestionInput[];
  questions?: MockQuestionInput[];
}

const mockAsyncTasks = new Map<
  string,
  {
    status: 'running' | 'completed';
    readyAt: number;
    createdAt: number;
    modelingSummary: string;
    ontologyText: string;
    ontologyFileName: string;
    answers: Array<{
      qaPairId: string;
      questionId: string;
      beforeAnswer: string;
      afterAnswer: string;
    }>;
  }
>();

function pickFiles(body: MockPayload | undefined): MockFileInput[] {
  return body?.documents ?? body?.files ?? [];
}

function pickCases(body: MockPayload | undefined): MockQuestionInput[] {
  return body?.qaCases ?? body?.questions ?? [];
}

export async function registerMockConnectorRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.get('/mock/http-sync/health', async () => ({
    ok: true,
    protocol: 'sync',
    name: 'Reference Sync HTTP Connector Adapter',
  }));

  app.post<{ Body: MockPayload }>('/mock/http-sync/evaluate', async (req) => {
    const files = pickFiles(req.body);
    const qaCases = pickCases(req.body);
    const session = buildMockSession(files);
    const lifted = synthesizeMockTurtle(files);
    const answers = qaCases.map((q) => {
      const id = q.id ?? '';
      return {
        qaPairId: id,
        questionId: id,
        beforeAnswer: answerBeforeModeling(session.rawLines, q.question ?? ''),
        afterAnswer: answerAfterModeling(session, q.question ?? ''),
      };
    });
    return {
      modelingSummary: session.modelingSummary,
      ontologyText: lifted.ontologyText,
      ontologyFileName: lifted.ontologyFilename,
      answers,
    };
  });

  app.get('/mock/http-staged/health', async () => ({
    ok: true,
    protocol: 'staged',
    name: 'Reference Staged HTTP Connector Adapter',
  }));

  app.post<{ Body: MockPayload }>('/mock/http-staged/before', async (req) => {
    const files = pickFiles(req.body);
    const qaCases = pickCases(req.body);
    const session = buildMockSession(files);
    return {
      answers: qaCases.map((q) => {
        const id = q.id ?? '';
        return {
          qaPairId: id,
          questionId: id,
          answer: answerBeforeModeling(session.rawLines, q.question ?? ''),
        };
      }),
    };
  });

  app.post<{ Body: MockPayload }>('/mock/http-staged/model', async (req) => {
    const files = pickFiles(req.body);
    const session = buildMockSession(files);
    mockSessions.set(session.sessionId, session);
    pruneMapByTtlAndCap(mockSessions);
    const lifted = synthesizeMockTurtle(files);
    return {
      sessionId: session.sessionId,
      modelingSummary: session.modelingSummary,
      ontologyText: lifted.ontologyText,
      ontologyFileName: lifted.ontologyFilename,
    };
  });

  app.post<{ Body: MockPayload }>('/mock/http-staged/after', async (req) => {
    const files = pickFiles(req.body);
    const qaCases = pickCases(req.body);
    const session =
      (req.body?.sessionId
        ? mockSessions.get(req.body.sessionId)
        : undefined) ?? buildMockSession(files);
    return {
      answers: qaCases.map((q) => {
        const id = q.id ?? '';
        return {
          qaPairId: id,
          questionId: id,
          answer: answerAfterModeling(session, q.question ?? ''),
        };
      }),
    };
  });

  app.get('/mock/http-async/health', async () => ({
    ok: true,
    protocol: 'async',
    name: 'Reference Async HTTP Connector Adapter',
  }));

  app.post<{ Body: MockPayload }>('/mock/http-async/tasks', async (req) => {
    const files = pickFiles(req.body);
    const qaCases = pickCases(req.body);
    const taskId = generateId('task');
    const session = buildMockSession(files);
    const lifted = synthesizeMockTurtle(files);
    const answers = qaCases.map((q) => {
      const id = q.id ?? '';
      return {
        qaPairId: id,
        questionId: id,
        beforeAnswer: answerBeforeModeling(session.rawLines, q.question ?? ''),
        afterAnswer: answerAfterModeling(session, q.question ?? ''),
      };
    });
    mockAsyncTasks.set(taskId, {
      status: 'running',
      readyAt: Date.now() + 30,
      createdAt: Date.now(),
      modelingSummary: session.modelingSummary,
      ontologyText: lifted.ontologyText,
      ontologyFileName: lifted.ontologyFilename,
      answers,
    });
    pruneMapByTtlAndCap(mockAsyncTasks);
    return { taskId, status: 'running' };
  });

  app.get<{ Params: { taskId: string } }>(
    '/mock/http-async/tasks/:taskId',
    async (req, reply) => {
      const task = mockAsyncTasks.get(req.params.taskId);
      if (!task) {
        return reply.code(404).send({ message: 'Task not found.' });
      }
      if (Date.now() < task.readyAt) {
        return { taskId: req.params.taskId, status: 'running' };
      }
      task.status = 'completed';
      return {
        taskId: req.params.taskId,
        status: 'completed',
        modelingSummary: task.modelingSummary,
        ontologyText: task.ontologyText,
        ontologyFileName: task.ontologyFileName,
        answers: task.answers,
      };
    },
  );
}
