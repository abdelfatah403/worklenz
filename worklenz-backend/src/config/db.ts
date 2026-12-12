import pgModule, { PoolClient, QueryResult } from "pg";
import dbConfig from "./db-config";
import { isReadOnlyDbContext } from "../shared/view-as-context";

const pg =
  process.env.USE_PG_NATIVE === "true" && pgModule.native
    ? pgModule.native
    : pgModule;

// Configure pg to return DATE types as strings to prevent timezone conversion issues
// PostgreSQL DATE type (OID 1082) should be returned as 'YYYY-MM-DD' string
// This prevents the pg library from converting dates to JavaScript Date objects at midnight UTC,
// which causes dates to shift by one day for users in negative GMT offsets (e.g., GMT-3)
const types = pg.types;
types.setTypeParser(1082, (val: string) => val); // 1082 is the OID for DATE type

const pool = new pg.Pool(dbConfig);

pool.on("error", (err: Error) => {
  // eslint-disable-next-line no-console
  console.error("pg idle client error", err, err.message, err.stack);
});

/**
 * "View as" (shared/view-as-context.ts): run the statement in a READ ONLY transaction so the
 * request cannot write anything, whatever the handler does.
 */
const readOnlyQuery = async (text: string, params?: unknown[]): Promise<QueryResult<any>> => {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    try {
      const result = (await client.query(text, params)) as QueryResult<any>;
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {
        broken = true;
      });
      throw error;
    }
  } finally {
    client.release(broken);
  }
};

/**
 * "View as": a pooled client whose transactions are all READ ONLY until it is released; the
 * default is restored before the client goes back to the pool (or the client is discarded).
 */
const readOnlyConnect = async (): Promise<PoolClient> => {
  const client = await pool.connect();
  try {
    await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
  } catch (error) {
    client.release(true);
    throw error;
  }
  const release = client.release.bind(client);
  client.release = (destroy?: Error | boolean) => {
    if (destroy) {
      release(destroy);
      return;
    }
    client
      .query("SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE")
      .then(() => release())
      .catch(() => release(true));
  };
  return client;
};

export default {
  pool,
  query: (text: string, params?: unknown[]) =>
    (isReadOnlyDbContext() ? readOnlyQuery(text, params) : pool.query(text, params)) as Promise<QueryResult<any>>,
  connect: (): Promise<PoolClient> => (isReadOnlyDbContext() ? readOnlyConnect() : pool.connect()),
};
