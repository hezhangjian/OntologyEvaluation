import path from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { ReportValidationError } from './errors.js';

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const UTF8_FILENAME_FLAG = 0x0800;
const ENCRYPTED_ENTRY_FLAG = 0x0001;
const ZIP_VERSION_20 = 20;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const MAX_ZIP_COMMENT_BYTES = 0xffff;

export interface ZipArchiveEntry {
  readonly name: string;
  readonly data: Buffer;
}

export interface ExtractZipOptions {
  readonly maxEntries: number;
  readonly maxEntryBytes: number;
  readonly maxTotalUncompressedBytes: number;
}

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = date.getUTCSeconds();

  const dosTime =
    ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);

  return { dosTime, dosDate };
}

export function createZipArchive(
  entries: readonly ZipArchiveEntry[],
  mtime: Date = new Date(),
): Buffer {
  const { dosTime, dosDate } = encodeDosDateTime(mtime);
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const compressed = deflateRawSync(uncompressed);
    const entryCrc = crc32(uncompressed) >>> 0;

    const localHeader = Buffer.alloc(30 + nameBuf.byteLength);
    localHeader.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
    localHeader.writeUInt16LE(ZIP_VERSION_20, 4);
    localHeader.writeUInt16LE(UTF8_FILENAME_FLAG, 6);
    localHeader.writeUInt16LE(METHOD_DEFLATE, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(entryCrc, 14);
    localHeader.writeUInt32LE(compressed.byteLength, 18);
    localHeader.writeUInt32LE(uncompressed.byteLength, 22);
    localHeader.writeUInt16LE(nameBuf.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.byteLength);
    centralHeader.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
    centralHeader.writeUInt16LE(ZIP_VERSION_20, 4);
    centralHeader.writeUInt16LE(ZIP_VERSION_20, 6);
    centralHeader.writeUInt16LE(UTF8_FILENAME_FLAG, 8);
    centralHeader.writeUInt16LE(METHOD_DEFLATE, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(entryCrc, 16);
    centralHeader.writeUInt32LE(compressed.byteLength, 20);
    centralHeader.writeUInt32LE(uncompressed.byteLength, 24);
    centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    nameBuf.copy(centralHeader, 46);

    localChunks.push(localHeader, compressed);
    centralChunks.push(centralHeader);
    localOffset += localHeader.byteLength + compressed.byteLength;
  }

  const centralDirBuffer = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.byteLength, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDirBuffer, eocd]);
}

function findEndOfCentralDirectory(zipBuffer: Buffer): number {
  if (zipBuffer.byteLength < 22) {
    throw new ReportValidationError('Invalid or corrupted ZIP archive.');
  }

  const minOffset = Math.max(0, zipBuffer.byteLength - 22 - MAX_ZIP_COMMENT_BYTES);
  for (let pos = zipBuffer.byteLength - 22; pos >= minOffset; pos -= 1) {
    if (zipBuffer.readUInt32LE(pos) === END_OF_CENTRAL_DIR_SIG) {
      const commentLength = zipBuffer.readUInt16LE(pos + 20);
      if (pos + 22 + commentLength === zipBuffer.byteLength) {
        return pos;
      }
    }
  }

  throw new ReportValidationError('Invalid or corrupted ZIP archive.');
}

function shouldIgnoreMetadataEntry(normalizedName: string): boolean {
  if (
    normalizedName.startsWith('__MACOSX/') ||
    normalizedName.includes('/__MACOSX/')
  ) {
    return true;
  }
  const base = path.posix.basename(normalizedName);
  return base === '.DS_Store' || base === 'Thumbs.db' || base.startsWith('._');
}

export function extractZipEntries(
  zipBuffer: Buffer,
  options: ExtractZipOptions,
): ZipArchiveEntry[] {
  const eocdOffset = findEndOfCentralDirectory(zipBuffer);
  const diskNumber = zipBuffer.readUInt16LE(eocdOffset + 4);
  const cdDiskNumber = zipBuffer.readUInt16LE(eocdOffset + 6);
  const diskEntries = zipBuffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdDiskNumber !== 0 || diskEntries !== totalEntries) {
    throw new ReportValidationError(
      'Multi-disk ZIP archives are not supported.',
    );
  }
  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new ReportValidationError('ZIP64 archives are not supported.');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new ReportValidationError('Invalid or corrupted ZIP archive.');
  }

  const maxRawEntries = options.maxEntries * 4 + 64;
  if (totalEntries > maxRawEntries) {
    throw new ReportValidationError(
      `ZIP archive exceeds maximum of ${options.maxEntries} report files.`,
    );
  }

  const extracted: ZipArchiveEntry[] = [];
  let totalUncompressedBytes = 0;
  let cdPos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries; i += 1) {
    if (
      cdPos + 46 > cdEnd ||
      zipBuffer.readUInt32LE(cdPos) !== CENTRAL_DIR_HEADER_SIG
    ) {
      throw new ReportValidationError('Invalid or corrupted ZIP archive.');
    }

    const flags = zipBuffer.readUInt16LE(cdPos + 8);
    const method = zipBuffer.readUInt16LE(cdPos + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cdPos + 16);
    const compressedSize = zipBuffer.readUInt32LE(cdPos + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cdPos + 24);
    const fileNameLen = zipBuffer.readUInt16LE(cdPos + 28);
    const extraLen = zipBuffer.readUInt16LE(cdPos + 30);
    const commentLen = zipBuffer.readUInt16LE(cdPos + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cdPos + 42);

    const nextCdPos = cdPos + 46 + fileNameLen + extraLen + commentLen;
    if (nextCdPos > cdEnd) {
      throw new ReportValidationError('Invalid or corrupted ZIP archive.');
    }

    const rawName = zipBuffer
      .subarray(cdPos + 46, cdPos + 46 + fileNameLen)
      .toString('utf8');
    const normalizedName = rawName.replace(/\\/g, '/');
    cdPos = nextCdPos;

    if (
      !normalizedName ||
      normalizedName.endsWith('/') ||
      shouldIgnoreMetadataEntry(normalizedName)
    ) {
      continue;
    }

    if ((flags & ENCRYPTED_ENTRY_FLAG) !== 0) {
      throw new ReportValidationError(
        `ZIP archive entry '${normalizedName}' is encrypted and cannot be imported.`,
      );
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new ReportValidationError('ZIP64 archives are not supported.');
    }

    if (extracted.length + 1 > options.maxEntries) {
      throw new ReportValidationError(
        `ZIP archive exceeds maximum of ${options.maxEntries} report files.`,
      );
    }
    if (uncompressedSize > options.maxEntryBytes) {
      throw new ReportValidationError(
        `ZIP archive entry '${normalizedName}' exceeds maximum allowed size.`,
      );
    }
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > options.maxTotalUncompressedBytes) {
      throw new ReportValidationError(
        'Uncompressed ZIP archive content exceeds maximum allowed size.',
      );
    }

    if (
      localHeaderOffset + 30 > cdOffset ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER_SIG
    ) {
      throw new ReportValidationError('Invalid or corrupted ZIP archive.');
    }

    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > cdOffset) {
      throw new ReportValidationError('Invalid or corrupted ZIP archive.');
    }

    const rawSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === METHOD_STORE) {
      data = Buffer.from(rawSlice);
    } else if (method === METHOD_DEFLATE) {
      try {
        data = inflateRawSync(rawSlice, {
          maxOutputLength: options.maxEntryBytes,
        });
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'ERR_BUFFER_TOO_LARGE'
        ) {
          throw new ReportValidationError(
            `ZIP archive entry '${normalizedName}' exceeds maximum allowed size.`,
          );
        }
        throw new ReportValidationError(
          `ZIP archive entry '${normalizedName}' could not be decompressed.`,
        );
      }
    } else {
      throw new ReportValidationError(
        `ZIP archive entry '${normalizedName}' uses unsupported compression method ${method}.`,
      );
    }

    if (
      data.byteLength !== uncompressedSize ||
      (crc32(data) >>> 0) !== expectedCrc
    ) {
      throw new ReportValidationError(
        `ZIP archive entry '${normalizedName}' failed integrity verification.`,
      );
    }

    extracted.push({ name: normalizedName, data });
  }

  return extracted;
}
