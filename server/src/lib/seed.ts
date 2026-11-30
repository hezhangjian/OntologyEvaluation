import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { getDb } from "./db";
import { CORPUS_DIR, RUNS_DIR, ensureDataDirs } from "./paths";

const EVAL_SET_ID = "smt-x200-weld-20260816";
const CORPUS_VERSION = "x200-weld-20260816";
const PLATFORM_KEY = "local-ref";

const QUESTIONS: Array<{
  cq_id: string;
  question: string;
  expected_answer: string;
}> = [
  {
    cq_id: "CQ-01",
    question: "异常发生在哪条产线、哪个产品？",
    expected_answer: "产线 SMT-03；产品 X200 控制板",
  },
  {
    cq_id: "CQ-02",
    question: "主要不良形态集中在哪个区域？有哪些表现？",
    expected_answer: "BGA；虚焊、润湿不良；少量连锡",
  },
  {
    cq_id: "CQ-03",
    question: "SPI 检查结论是什么？能否据此排除锡膏印刷问题？",
    expected_answer:
      "SPI 总体正常；厚度与印刷偏移无明显异常；报告未据此排除全部根因",
  },
  {
    cq_id: "CQ-04",
    question: "贴片环节现场检查结论？",
    expected_answer: "贴片机 M03 运行正常；检查期间无设备告警",
  },
  {
    cq_id: "CQ-05",
    question: "回流焊设备与近期变更是什么？",
    expected_answer:
      "RF-03；近期维护并调整部分温区；曲线仍在现行标准内，但 BGA 升温速度较维护前略有变化",
  },
  {
    cq_id: "CQ-06",
    question: "异常产品主要使用哪批锡膏？来料检验结果？",
    expected_answer:
      "Lot-0821；来料检验合格；尚无证据表明锡膏本身质量问题",
  },
  {
    cq_id: "CQ-07",
    question: "夜班操作与锡膏回温有哪些偏离工艺要求的线索？",
    expected_answer: "可能未完全回温即使用；个别班次回温时间短于工艺要求",
  },
  {
    cq_id: "CQ-08",
    question: "环境因素有哪些相关记录？",
    expected_answer: "8 月 12–15 日夜间湿度较高；部分时段接近工艺控制上限",
  },
  {
    cq_id: "CQ-09",
    question: "报告认为需要重点关注哪些因素？当前能否判定单一根因？",
    expected_answer:
      "回温时间、环境湿度、回流焊曲线、夜班操作；当前证据不足以判定单一根因",
  },
  {
    cq_id: "CQ-10",
    question: "报告给出的后续建议有哪些？",
    expected_answer:
      "严格执行回温与使用时间；重确认 RF-03 曲线；异常 BGA 增加 X-Ray；加强夜班温湿度监控；持续跟踪后续批次",
  },
];

const SAMPLE_DOC = `# X200 控制板焊接异常调查报告（脱敏种子）

日期：2026-08-16
产线：SMT-03
产品：X200 控制板

## 现象
BGA 区域虚焊、润湿不良，少量连锡；部分板功能测试中间歇性通信失败。

## 检查
- SPI：总体正常，厚度与印刷偏移无明显异常。
- 贴片：贴片机 M03 运行正常，检查期间无设备告警。
- 回流焊：设备 RF-03；近期维护并调整部分温区；曲线仍在现行标准内，但 BGA 升温速度较维护前略有变化。
- 锡膏：Lot-0821，来料检验合格。
- 操作：夜班可能未完全回温即使用，个别班次回温时间短于工艺要求。
- 环境：8 月 12–15 日夜间湿度较高，部分时段接近工艺控制上限。

## 结论与建议
重点关注回温时间、环境湿度、回流焊曲线、夜班操作；当前证据不足以判定单一根因。
建议：严格执行回温与使用时间；重确认 RF-03 曲线；异常 BGA 增加 X-Ray；加强夜班温湿度监控；持续跟踪后续批次。
`;

const ANSWERS_CSV = `cq_id,answer
CQ-01,"产线 SMT-03；产品 X200 控制板"
CQ-02,"BGA；虚焊、润湿不良；少量连锡"
CQ-03,"SPI 总体正常；厚度与印刷偏移无明显异常；报告未据此排除全部根因"
CQ-04,"贴片机 M03 运行正常；检查期间无设备告警"
CQ-05,"RF-03；近期维护并调整部分温区；曲线仍在现行标准内，但 BGA 升温速度较维护前略有变化"
CQ-06,"Lot-0821；来料检验合格；尚无证据表明锡膏本身质量问题"
CQ-07,"可能未完全回温即使用；个别班次回温时间短于工艺要求"
CQ-08,"8 月 12–15 日夜间湿度较高；部分时段接近工艺控制上限"
CQ-09,"回温时间、环境湿度、回流焊曲线、夜班操作；当前证据不足以判定单一根因"
CQ-10,"严格执行回温与使用时间；重确认 RF-03 曲线；异常 BGA 增加 X-Ray；加强夜班温湿度监控；持续跟踪后续批次"
`;

const ONTOLOGY_TTL = `@prefix : <http://example.org/oe#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

:LineSMT03 a :ProductionLine ; rdfs:label "SMT-03" .
:ProductX200 a :Product ; rdfs:label "X200 控制板" .
:IssueWeld a :QualityIssue ; :onLine :LineSMT03 ; :onProduct :ProductX200 .
`;

/** Create missing demo artifacts without replacing a user's recorded inputs. */
export function ensureSeedArtifacts(): { docsRoot: string; docPath: string; contentHash: string } {
  ensureDataDirs();
  const docsRoot = path.join(CORPUS_DIR, CORPUS_VERSION);
  fs.mkdirSync(docsRoot, { recursive: true });
  const docPath = path.join(docsRoot, "X200-weld-report.md");
  writeIfMissing(docPath, SAMPLE_DOC);
  const contentHash = createHash("sha256").update(fs.readFileSync(docPath)).digest("hex");

  const runBuildDir = path.join(RUNS_DIR, PLATFORM_KEY, CORPUS_VERSION);
  fs.mkdirSync(runBuildDir, { recursive: true });
  writeIfMissing(path.join(runBuildDir, "ontology.ttl"), ONTOLOGY_TTL);
  writeIfMissing(path.join(runBuildDir, "answers.csv"), ANSWERS_CSV);

  return { docsRoot, docPath, contentHash };
}

export function seedIfEmpty(): { seeded: boolean; message: string } {
  const db = getDb();
  const existing = db
    .prepare(`SELECT COUNT(*) AS c FROM eval_sets`)
    .get() as { c: number };
  if (existing.c > 0) {
    return { seeded: false, message: "Database already has eval sets" };
  }

  const { docsRoot, docPath, contentHash } = ensureSeedArtifacts();

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO eval_sets (id, name, version, corpus_version, docs_root, locked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      EVAL_SET_ID,
      "X200 控制板焊接异常",
      "v0.1",
      CORPUS_VERSION,
      docsRoot,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO documents (id, eval_set_id, path, content_hash) VALUES (?, ?, ?, ?)`,
    ).run(randomUUID(), EVAL_SET_ID, docPath, contentHash);

    const insertQ = db.prepare(
      `INSERT INTO questions (
         id, eval_set_id, scenario_id, cq_id, question, expected_answer,
         query_sparql, query_cypher, evidence_doc_ids, author
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
    );
    for (const q of QUESTIONS) {
      insertQ.run(
        randomUUID(),
        EVAL_SET_ID,
        "SMT-X200-weld",
        q.cq_id,
        q.question,
        q.expected_answer,
        "seed",
      );
    }

    db.prepare(
      `INSERT INTO platforms (
         id, platform_id, name, adapter_type, endpoint, model_name,
         params_json, secret_env_name, created_at
       ) VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, ?)`,
    ).run(
      randomUUID(),
      PLATFORM_KEY,
      "本地参考平台",
      "local-manual",
      JSON.stringify({ note: "reads runs/local-ref/<build>/" }),
      now,
    );
  });
  tx();

  return {
    seeded: true,
    message: `Seeded eval set ${EVAL_SET_ID} with ${QUESTIONS.length} CQs and local-ref platform`,
  };
}

function writeIfMissing(filename: string, content: string): void {
  try {
    fs.writeFileSync(filename, content, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
