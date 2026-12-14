import {
  DataSourceTableType,
  type DataSourceTable,
} from '@ontology-evaluation/api/types';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import pg from 'pg';
import type {
  DataSourceBinding,
  StoredMysqlDataSourceConfig,
  StoredPostgresqlDataSourceConfig,
} from './data-source-config.js';

const CONNECTION_TIMEOUT_MS = 8_000;
const QUERY_TIMEOUT_MS = 8_000;

export class DataSourceConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataSourceConnectionError';
  }
}

export interface DataSourceInspector {
  testConnection(binding: DataSourceBinding): Promise<void>;
  listTables(binding: DataSourceBinding): Promise<DataSourceTable[]>;
}

interface RawMetadataRow {
  schemaName: string;
  tableName: string;
  tableType: string;
  columnName: string | null;
  dataType: string | null;
  isNullable: string | null;
}

function formatConnectionError(prefix: string, error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return `${prefix}: ${error.message.trim()}`;
  }
  return `${prefix}.`;
}

function groupMetadataRows(rows: readonly RawMetadataRow[]): DataSourceTable[] {
  const tableMap = new Map<string, DataSourceTable>();

  for (const row of rows) {
    const key = `${row.schemaName}\0${row.tableName}`;
    let entry = tableMap.get(key);
    if (!entry) {
      entry = {
        schemaName: row.schemaName,
        tableName: row.tableName,
        tableType:
          row.tableType.toUpperCase() === 'VIEW'
            ? DataSourceTableType.view
            : DataSourceTableType.table,
        columns: [],
      };
      tableMap.set(key, entry);
    }

    if (row.columnName) {
      entry.columns?.push({
        name: row.columnName,
        dataType: row.dataType ?? 'unknown',
        nullable: (row.isNullable ?? '').toUpperCase() === 'YES',
      });
    }
  }

  return Array.from(tableMap.values());
}

async function withPostgresqlClient<T>(
  config: StoredPostgresqlDataSourceConfig,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.username,
    password: config.password,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
    statement_timeout: QUERY_TIMEOUT_MS,
  });

  try {
    await client.connect();
    return await fn(client);
  } catch (error) {
    throw new DataSourceConnectionError(
      formatConnectionError('Failed to connect to PostgreSQL data source', error),
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function withMysqlConnection<T>(
  config: StoredMysqlDataSourceConfig,
  fn: (connection: mysql.Connection) => Promise<T>,
): Promise<T> {
  let connection: mysql.Connection | undefined;
  try {
    connection = await mysql.createConnection({
      host: config.host,
      port: config.port,
      database: config.database,
      user: config.username,
      password: config.password,
      connectTimeout: CONNECTION_TIMEOUT_MS,
    });
    return await fn(connection);
  } catch (error) {
    throw new DataSourceConnectionError(
      formatConnectionError('Failed to connect to MySQL data source', error),
    );
  } finally {
    if (connection) {
      await connection.end().catch(() => undefined);
    }
  }
}

export const defaultDataSourceInspector: DataSourceInspector = {
  async testConnection(binding: DataSourceBinding): Promise<void> {
    switch (binding.type) {
      case 'postgresql':
        await withPostgresqlClient(binding.config, async (client) => {
          await client.query('SELECT 1');
        });
        return;

      case 'mysql':
        await withMysqlConnection(binding.config, async (connection) => {
          await connection.query({
            sql: 'SELECT 1',
            timeout: QUERY_TIMEOUT_MS,
          });
        });
        return;
    }
  },

  async listTables(binding: DataSourceBinding): Promise<DataSourceTable[]> {
    switch (binding.type) {
      case 'postgresql':
        return withPostgresqlClient(binding.config, async (client) => {
          const result = await client.query<{
            schema_name: string;
            table_name: string;
            table_type: string;
            column_name: string | null;
            data_type: string | null;
            is_nullable: string | null;
          }>(`
            SELECT
              t.table_schema AS schema_name,
              t.table_name AS table_name,
              t.table_type AS table_type,
              c.column_name AS column_name,
              c.data_type AS data_type,
              c.is_nullable AS is_nullable
            FROM information_schema.tables t
            LEFT JOIN information_schema.columns c
              ON c.table_catalog = t.table_catalog
             AND c.table_schema = t.table_schema
             AND c.table_name = t.table_name
            WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
              AND t.table_schema NOT LIKE 'pg_toast%'
              AND t.table_type IN ('BASE TABLE', 'VIEW')
            ORDER BY t.table_schema ASC, t.table_name ASC, c.ordinal_position ASC
          `);

          return groupMetadataRows(
            result.rows.map((row) => ({
              schemaName: row.schema_name,
              tableName: row.table_name,
              tableType: row.table_type,
              columnName: row.column_name,
              dataType: row.data_type,
              isNullable: row.is_nullable,
            })),
          );
        });

      case 'mysql':
        return withMysqlConnection(binding.config, async (connection) => {
          interface MysqlMetadataPacket extends RowDataPacket {
            schema_name: string;
            table_name: string;
            table_type: string;
            column_name: string | null;
            data_type: string | null;
            is_nullable: string | null;
          }

          const [rows] = await connection.query<MysqlMetadataPacket[]>({
            sql: `
              SELECT
                t.TABLE_SCHEMA AS schema_name,
                t.TABLE_NAME AS table_name,
                t.TABLE_TYPE AS table_type,
                c.COLUMN_NAME AS column_name,
                c.DATA_TYPE AS data_type,
                c.IS_NULLABLE AS is_nullable
              FROM information_schema.TABLES t
              LEFT JOIN information_schema.COLUMNS c
                ON c.TABLE_SCHEMA = t.TABLE_SCHEMA
               AND c.TABLE_NAME = t.TABLE_NAME
              WHERE t.TABLE_SCHEMA = ?
                AND t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')
              ORDER BY t.TABLE_NAME ASC, c.ORDINAL_POSITION ASC
            `,
            values: [binding.config.database],
            timeout: QUERY_TIMEOUT_MS,
          });

          return groupMetadataRows(
            rows.map((row) => ({
              schemaName: row.schema_name,
              tableName: row.table_name,
              tableType: row.table_type,
              columnName: row.column_name,
              dataType: row.data_type,
              isNullable: row.is_nullable,
            })),
          );
        });
    }
  },
};
