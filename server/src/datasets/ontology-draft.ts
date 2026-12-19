import { Readable } from 'node:stream';
import {
  OntologyFormat,
  type DatasetDocument,
  type SynthesizeDatasetOntologyDraftReq,
  type SynthesizeDatasetOntologyDraftResp,
} from '@ontology-evaluation/api/types';
import type { AppDatabase } from '../db/index.js';
import { analyzeOntologyContent } from '../ontology/analyzer.js';
import { synthesizeOntologyFromCsvFiles } from '../ontology/synthesize-from-csv.js';
import { datasetExists } from './dataset-store.js';
import {
  deleteDatasetDocument,
  listAllDatasetDocuments,
  loadDatasetDocumentsWithContent,
  uploadDatasetDocument,
} from './document-store.js';
import { DatasetNotFoundError, DatasetValidationError } from './errors.js';

export async function synthesizeDatasetOntologyDraft(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
  req?: SynthesizeDatasetOntologyDraftReq,
): Promise<SynthesizeDatasetOntologyDraftResp> {
  if (!datasetExists(db, datasetId)) {
    throw new DatasetNotFoundError();
  }

  const loadedDocs = loadDatasetDocumentsWithContent(db, storageDir, datasetId);
  const csvInputs = loadedDocs
    .filter(({ document, contentText }) => {
      const name = (document.fileName ?? '').toLowerCase();
      return Boolean(contentText?.trim()) && name.endsWith('.csv');
    })
    .map(({ document, contentText }) => ({
      fileName: document.fileName ?? 'table.csv',
      content: contentText!,
    }));

  if (csvInputs.length === 0) {
    throw new DatasetValidationError(
      'No CSV documents found in this dataset to synthesize an ontology draft from.',
    );
  }

  const rawName = (req?.fileName ?? '').trim() || 'synthesized-draft.ttl';
  const fileName = rawName.toLowerCase().endsWith('.ttl')
    ? rawName
    : `${rawName}.ttl`;

  const synthesized = synthesizeOntologyFromCsvFiles(csvInputs);
  const analysis = analyzeOntologyContent({
    content: synthesized.turtle,
    fileName,
    format: OntologyFormat.turtle,
  });

  let savedDocument: DatasetDocument | null = null;
  if (req?.saveToDataset) {
    // Replace any existing draft document of the same fileName cleanly.
    const existing = listAllDatasetDocuments(db, datasetId).find(
      (d) => d.fileName === fileName,
    );
    if (existing?.id) {
      deleteDatasetDocument(db, storageDir, datasetId, existing.id);
    }
    savedDocument = await uploadDatasetDocument(db, storageDir, datasetId, {
      fileName,
      mimeType: 'text/turtle',
      stream: Readable.from(Buffer.from(synthesized.turtle, 'utf8')),
    });
  }

  return {
    fileName,
    turtle: synthesized.turtle,
    sourceCsvDocuments: synthesized.sourceCsvFiles,
    classCount: synthesized.classCount,
    objectPropertyCount: synthesized.objectPropertyCount,
    datatypePropertyCount: synthesized.datatypePropertyCount,
    savedDocument,
    analysis,
  };
}
