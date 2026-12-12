import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  createDatasetQuestion,
  deleteDatasetFile,
  deleteDatasetQuestion,
  getDataset,
  getDownloadDatasetFileUrl,
  importDatasetQuestions,
  uploadDatasetFile,
} from "@ontology-evaluation/api/client";
import type { Dataset, DatasetFile } from "@ontology-evaluation/api/types";
import { Download, Eye, Plus, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { CodeBlock, ErrorAlert, Modal } from "@/components/ui/PageUi";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import {
  downloadTextFile,
  extractApiError,
  formatBytes,
} from "@/lib/format";

export function DatasetDetailPage() {
  const { datasetId = "" } = useParams();
  const { t } = useTranslation();

  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadingQuestions, setUploadingQuestions] = useState(false);
  const [importMode, setImportMode] = useState<"replace" | "append">("replace");
  const [error, setError] = useState<string | null>(null);

  const [questionText, setQuestionText] = useState("");
  const [expectedText, setExpectedText] = useState("");
  const [addingQuestion, setAddingQuestion] = useState(false);

  const [previewFile, setPreviewFile] = useState<DatasetFile | null>(null);

  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const questionInputRef = useRef<HTMLInputElement | null>(null);

  useBreadcrumbs([
    { label: t("nav.datasets"), href: "/datasets" },
    { label: dataset?.name || datasetId },
  ]);

  const load = useCallback(async () => {
    if (!datasetId) return;
    setLoading(true);
    try {
      const data = await getDataset(datasetId);
      setDataset(data);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSourceFilesChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!datasetId || selected.length === 0) return;

    setUploadingFiles(true);
    setError(null);
    try {
      for (const file of selected) {
        await uploadDatasetFile(datasetId, { file });
      }
      await load();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleDeleteFile = async (fileId?: string) => {
    if (!datasetId || !fileId) return;
    try {
      await deleteDatasetFile(datasetId, fileId);
      await load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const handleQuestionsFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!datasetId || !file) return;

    setUploadingQuestions(true);
    setError(null);
    try {
      const updated = await importDatasetQuestions(datasetId, {
        file,
        mode: importMode,
      });
      setDataset(updated);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setUploadingQuestions(false);
    }
  };

  const handleAddQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!datasetId || !questionText.trim() || !expectedText.trim()) return;
    setAddingQuestion(true);
    setError(null);
    try {
      await createDatasetQuestion(datasetId, {
        question: questionText.trim(),
        expectedAnswer: expectedText.trim(),
      });
      setQuestionText("");
      setExpectedText("");
      await load();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setAddingQuestion(false);
    }
  };

  const handleDeleteQuestion = async (questionId?: string) => {
    if (!datasetId || !questionId) return;
    try {
      await deleteDatasetQuestion(datasetId, questionId);
      await load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const downloadCsvTemplate = () => {
    const csv = [
      "question,expectedAnswer",
      '"订单O101对应的客户所属大区和订单金额分别是多少？","华东大区，128500元"',
      '"客户C02的信用等级是什么？","AAA"',
    ].join("\n");
    downloadTextFile("questions-template.csv", csv, "text/csv;charset=utf-8");
  };

  const downloadJsonTemplate = () => {
    const json = JSON.stringify(
      [
        {
          question: "订单O101对应的客户所属大区和订单金额分别是多少？",
          expectedAnswer: "华东大区，128500元",
        },
        {
          question: "客户C02的信用等级是什么？",
          expectedAnswer: "AAA",
        },
      ],
      null,
      2,
    );
    downloadTextFile(
      "questions-template.json",
      json,
      "application/json;charset=utf-8",
    );
  };

  if (loading && !dataset) {
    return (
      <div className="oe-page">
        <div className="oe-muted">{t("common.loading")}</div>
      </div>
    );
  }

  const files = dataset?.files ?? [];
  const questions = dataset?.questions ?? [];

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{dataset?.name ?? datasetId}</h1>
          {dataset?.description && (
            <p className="oe-page-subtitle">{dataset.description}</p>
          )}
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      {/* Section 1: Source Files Upload */}
      <section className="oe-card">
        <div className="oe-card-header">
          <div>
            <h2 className="oe-card-title">
              {t("datasets.sourceFilesTitle")} ({files.length})
            </h2>
            <p className="oe-card-hint">{t("datasets.sourceFilesHint")}</p>
          </div>
          <div className="oe-inline-row">
            <input
              hidden
              multiple
              onChange={handleSourceFilesChange}
              ref={sourceInputRef}
              type="file"
            />
            <button
              className="oe-btn oe-btn-primary"
              disabled={uploadingFiles}
              onClick={() => sourceInputRef.current?.click()}
              type="button"
            >
              <Upload size={14} />
              <span>
                {uploadingFiles
                  ? t("datasets.uploading")
                  : t("datasets.uploadFilesBtn")}
              </span>
            </button>
          </div>
        </div>

        {files.length === 0 ? (
          <div className="oe-empty">{t("datasets.noFiles")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("datasets.fileSize")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {files.map(f => (
                  <tr key={f.id}>
                    <td className="oe-mono">{f.filename}</td>
                    <td className="oe-muted">{formatBytes(f.sizeBytes)}</td>
                    <td>
                      <div className="oe-inline-row">
                        {f.previewText && (
                          <button
                            className="oe-btn oe-btn-sm"
                            onClick={() => setPreviewFile(f)}
                            type="button"
                          >
                            <Eye size={12} />
                            <span>{t("common.preview")}</span>
                          </button>
                        )}
                        {f.id && (
                          <a
                            className="oe-btn oe-btn-sm"
                            download
                            href={getDownloadDatasetFileUrl(datasetId, f.id)}
                          >
                            <Download size={12} />
                            <span>{t("common.download")}</span>
                          </a>
                        )}
                        <button
                          className="oe-btn oe-btn-sm oe-btn-danger"
                          onClick={() => handleDeleteFile(f.id)}
                          type="button"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 2: Test Questions Upload & Inline Add */}
      <section className="oe-card">
        <div className="oe-card-header">
          <div>
            <h2 className="oe-card-title">
              {t("datasets.questionsTitle")} ({questions.length})
            </h2>
            <p className="oe-card-hint">{t("datasets.questionsHint")}</p>
          </div>

          <div className="oe-inline-row">
            <button
              className="oe-btn oe-btn-sm"
              onClick={downloadCsvTemplate}
              type="button"
            >
              <Download size={12} />
              <span>{t("datasets.downloadCsvTpl")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={downloadJsonTemplate}
              type="button"
            >
              <Download size={12} />
              <span>{t("datasets.downloadJsonTpl")}</span>
            </button>

            <select
              aria-label="Import mode"
              className="oe-select"
              onChange={e =>
                setImportMode(e.target.value as "replace" | "append")
              }
              style={{ width: "auto", height: 34, padding: "0 10px" }}
              value={importMode}
            >
              <option value="replace">{t("datasets.importReplace")}</option>
              <option value="append">{t("datasets.importAppend")}</option>
            </select>

            <input
              accept=".csv,.json,.jsonl,text/csv,application/json"
              hidden
              onChange={handleQuestionsFileChange}
              ref={questionInputRef}
              type="file"
            />
            <button
              className="oe-btn oe-btn-primary"
              disabled={uploadingQuestions}
              onClick={() => questionInputRef.current?.click()}
              type="button"
            >
              <Upload size={14} />
              <span>
                {uploadingQuestions
                  ? t("datasets.uploading")
                  : t("datasets.uploadQuestionsBtn")}
              </span>
            </button>
          </div>
        </div>

        <form
          className="oe-inline-row"
          onSubmit={handleAddQuestion}
          style={{ marginBottom: 14 }}
        >
          <input
            className="oe-input"
            onChange={e => setQuestionText(e.target.value)}
            placeholder={t("datasets.questionInputPlaceholder")}
            style={{ flex: 2, minWidth: 220 }}
            value={questionText}
          />
          <input
            className="oe-input"
            onChange={e => setExpectedText(e.target.value)}
            placeholder={t("datasets.expectedInputPlaceholder")}
            style={{ flex: 2, minWidth: 220 }}
            value={expectedText}
          />
          <button
            className="oe-btn"
            disabled={
              addingQuestion || !questionText.trim() || !expectedText.trim()
            }
            type="submit"
          >
            <Plus size={14} />
            <span>{t("common.add")}</span>
          </button>
        </form>

        {questions.length === 0 ? (
          <div className="oe-empty">{t("datasets.noQuestions")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th style={{ width: 48 }}>#</th>
                  <th>{t("datasets.questionCol")}</th>
                  <th>{t("datasets.expectedCol")}</th>
                  <th style={{ width: 72 }}>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {questions.map((q, idx) => (
                  <tr key={q.id}>
                    <td className="oe-mono oe-muted">{idx + 1}</td>
                    <td>{q.question}</td>
                    <td>{q.expectedAnswer}</td>
                    <td>
                      <button
                        className="oe-btn oe-btn-sm oe-btn-danger"
                        onClick={() => handleDeleteQuestion(q.id)}
                        type="button"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        onClose={() => setPreviewFile(null)}
        open={Boolean(previewFile)}
        title={previewFile?.filename ?? ""}
        wide
      >
        <CodeBlock
          code={previewFile?.previewText ?? ""}
          title={`${previewFile?.filename ?? ""} (${formatBytes(previewFile?.sizeBytes)})`}
        />
      </Modal>
    </div>
  );
}
