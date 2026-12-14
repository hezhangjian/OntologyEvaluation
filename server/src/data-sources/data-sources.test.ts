import assert from 'node:assert/strict';
import net from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  DataSourceTableType,
  DataSourceType,
  type DataSource,
  type DataSourcePage,
  type DataSourceTableList,
  type TestDataSourceResp,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import type { DataSourceBinding } from './data-source-config.js';
import {
  DataSourceConnectionError,
  type DataSourceInspector,
} from './data-source-inspector.js';

async function findUnusedLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate ephemeral port.'));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
    server.on('error', reject);
  });
}

describe('DataSources API', () => {
  let app: FastifyInstance;
  let capturedTestBindings: DataSourceBinding[];

  beforeEach(async () => {
    capturedTestBindings = [];
    const mockInspector: DataSourceInspector = {
      async testConnection(binding) {
        capturedTestBindings.push(binding);
        if (binding.config.database === 'unreachable_db') {
          throw new DataSourceConnectionError(
            'Connection refused by upstream database.',
          );
        }
      },
      async listTables(binding) {
        if (binding.config.database === 'unreachable_db') {
          throw new DataSourceConnectionError(
            'Unable to query information_schema.',
          );
        }
        return [
          {
            schemaName:
              binding.type === 'postgresql' ? 'public' : binding.config.database,
            tableName: 'customer_order',
            tableType: DataSourceTableType.table,
            columns: [
              { name: 'id', dataType: 'bigint', nullable: false },
              { name: 'customer_name', dataType: 'varchar', nullable: true },
            ],
          },
          {
            schemaName:
              binding.type === 'postgresql' ? 'public' : binding.config.database,
            tableName: 'active_order_summary',
            tableType: DataSourceTableType.view,
            columns: [{ name: 'total_amount', dataType: 'numeric', nullable: true }],
          },
        ];
      },
    };

    app = await buildApp({
      dbPath: ':memory:',
      dataSourceInspector: mockInspector,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('supports CRUD, default ports, secret masking, and password lifecycle', async () => {
    const pgRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'WWI Postgres',
        description: 'Wide World Importers benchmark DB',
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'localhost',
          database: 'wideworldimporters',
          username: 'postgres',
          password: 'supersecretpassword',
        },
      },
    });
    assert.equal(pgRes.statusCode, 201);
    const createdPg = pgRes.json<DataSource>();
    assert.ok(createdPg.id?.startsWith('src_'));
    assert.equal(createdPg.type, DataSourceType.postgresql);
    assert.equal(createdPg.postgresqlConfig?.port, 5432);
    assert.equal(createdPg.postgresqlConfig?.passwordConfigured, true);
    assert.equal(createdPg.postgresqlConfig?.passwordMasked, 'supe****word');

    const mysqlRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'BEAVER MySQL',
        type: DataSourceType.mysql,
        mysqlConfig: {
          host: '10.0.0.15',
          database: 'beaver_dw',
          username: 'eval_reader',
        },
      },
    });
    assert.equal(mysqlRes.statusCode, 201);
    const createdMysql = mysqlRes.json<DataSource>();
    assert.equal(createdMysql.mysqlConfig?.port, 3306);
    assert.equal(createdMysql.mysqlConfig?.passwordConfigured, false);
    assert.equal(createdMysql.mysqlConfig?.passwordMasked, '');

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/data-sources?limit=10&offset=0',
    });
    assert.equal(listRes.statusCode, 200);
    const page = listRes.json<DataSourcePage>();
    assert.equal(page.total, 2);
    assert.equal(page.items?.length, 2);

    // Updating host without providing password keeps the stored password
    const patchKeepSecretRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/data-sources/${createdPg.id}`,
      payload: {
        postgresqlConfig: {
          host: 'db.internal.local',
          port: 15432,
        },
      },
    });
    assert.equal(patchKeepSecretRes.statusCode, 200);
    const keptPg = patchKeepSecretRes.json<DataSource>();
    assert.equal(keptPg.postgresqlConfig?.host, 'db.internal.local');
    assert.equal(keptPg.postgresqlConfig?.port, 15432);
    assert.equal(keptPg.postgresqlConfig?.passwordConfigured, true);
    assert.equal(keptPg.postgresqlConfig?.passwordMasked, 'supe****word');

    // Clearing password removes it cleanly
    const clearSecretRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/data-sources/${createdPg.id}`,
      payload: {
        postgresqlConfig: {
          clearPassword: true,
        },
      },
    });
    assert.equal(clearSecretRes.statusCode, 200);
    const clearedPg = clearSecretRes.json<DataSource>();
    assert.equal(clearedPg.postgresqlConfig?.passwordConfigured, false);
    assert.equal(clearedPg.postgresqlConfig?.passwordMasked, '');

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/data-sources/${createdMysql.id}`,
    });
    assert.equal(deleteRes.statusCode, 204);

    const missingRes = await app.inject({
      method: 'GET',
      url: `/api/v1/data-sources/${createdMysql.id}`,
    });
    assert.equal(missingRes.statusCode, 404);
  });

  it('rejects mismatched configs and malformed hosts with HTTP 400', async () => {
    const mismatchRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'Invalid Mix',
        type: DataSourceType.postgresql,
        mysqlConfig: {
          host: 'localhost',
          database: 'test_db',
          username: 'root',
        },
      },
    });
    assert.equal(mismatchRes.statusCode, 400);

    const invalidHostRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'Bad Host',
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'https://localhost:5432/path',
          database: 'test_db',
          username: 'postgres',
        },
      },
    });
    assert.equal(invalidHostRes.statusCode, 400);
  });

  it('reuses stored password on test only when type, host, and port match', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'Secured PG',
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'pg.prod.internal',
          port: 5432,
          database: 'ontology_eval',
          username: 'evaluator',
          password: 'stored-secret-token',
        },
      },
    });
    assert.equal(createRes.statusCode, 201);
    const saved = createRes.json<DataSource>();

    // Same type, host, and port -> reuses stored password
    const sameHostTest = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources/test',
      payload: {
        dataSourceId: saved.id,
        useStoredPassword: true,
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'PG.PROD.INTERNAL',
          port: 5432,
          database: 'ontology_eval',
          username: 'evaluator',
        },
      },
    });
    assert.equal(sameHostTest.statusCode, 200);
    assert.deepEqual(sameHostTest.json<TestDataSourceResp>(), { ok: true });
    assert.equal(capturedTestBindings.at(-1)?.config.password, 'stored-secret-token');

    // Different host -> must NOT leak stored password
    const diffHostTest = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources/test',
      payload: {
        dataSourceId: saved.id,
        useStoredPassword: true,
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'untrusted.example.com',
          port: 5432,
          database: 'ontology_eval',
          username: 'evaluator',
        },
      },
    });
    assert.equal(diffHostTest.statusCode, 200);
    assert.equal(capturedTestBindings.at(-1)?.config.password, '');

    // Upstream failure maps to 502 Bad Gateway
    const failTest = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources/test',
      payload: {
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'pg.prod.internal',
          port: 5432,
          database: 'unreachable_db',
          username: 'evaluator',
        },
      },
    });
    assert.equal(failTest.statusCode, 502);
  });

  it('lists discovered tables and maps upstream errors to 502', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'Catalog PG',
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'localhost',
          database: 'catalog_db',
          username: 'postgres',
        },
      },
    });
    const created = createRes.json<DataSource>();

    const tablesRes = await app.inject({
      method: 'GET',
      url: `/api/v1/data-sources/${created.id}/tables`,
    });
    assert.equal(tablesRes.statusCode, 200);
    const list = tablesRes.json<DataSourceTableList>();
    assert.equal(list.items?.length, 2);
    assert.equal(list.items?.[0]?.tableName, 'customer_order');
    assert.equal(list.items?.[0]?.tableType, DataSourceTableType.table);
    assert.equal(list.items?.[0]?.columns?.length, 2);
    assert.equal(list.items?.[1]?.tableType, DataSourceTableType.view);

    const notFoundTables = await app.inject({
      method: 'GET',
      url: '/api/v1/data-sources/src_nonexistent/tables',
    });
    assert.equal(notFoundTables.statusCode, 404);
  });

  it('maps real TCP driver connection failures for PostgreSQL and MySQL to 502', async () => {
    const realApp = await buildApp({ dbPath: ':memory:' });
    try {
      const closedPort = await findUnusedLocalPort();

      const pgFailRes = await realApp.inject({
        method: 'POST',
        url: '/api/v1/data-sources/test',
        payload: {
          type: DataSourceType.postgresql,
          postgresqlConfig: {
            host: '127.0.0.1',
            port: closedPort,
            database: 'test_db',
            username: 'postgres',
          },
        },
      });
      assert.equal(pgFailRes.statusCode, 502);

      const mysqlFailRes = await realApp.inject({
        method: 'POST',
        url: '/api/v1/data-sources/test',
        payload: {
          type: DataSourceType.mysql,
          mysqlConfig: {
            host: '127.0.0.1',
            port: closedPort,
            database: 'test_db',
            username: 'root',
          },
        },
      });
      assert.equal(mysqlFailRes.statusCode, 502);
    } finally {
      await realApp.close();
    }
  });
});
