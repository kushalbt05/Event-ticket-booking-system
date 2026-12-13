import "../config/environment.js";
import { AsyncLocalStorage } from "node:async_hooks";
import type { PrismaClient } from "../../generated/prisma/client.js";

const tursoUrl = process.env.TURSO_DATABASE_URL;
const PrismaClientConstructor = (tursoUrl
  ? (await import("../../generated/prisma-worker/client.js")).PrismaClient
  : (await import("../../generated/prisma/client.js")).PrismaClient) as typeof PrismaClient;
const requestClients = new AsyncLocalStorage<PrismaClient>();
const LibSqlAdapter = tursoUrl ? (await import("@prisma/adapter-libsql/web")).PrismaLibSql : null;
const localAdapter = !tursoUrl
  ? new (await import("@prisma/adapter-better-sqlite3")).PrismaBetterSqlite3({ url: process.env.DATABASE_URL ?? "file:./prisma/dev.db" })
  : null;
const localClient = localAdapter ? new PrismaClientConstructor({ adapter: localAdapter }) : null;

// Cloudflare handles several HTTP requests in one isolate. A shared libSQL adapter
// can resolve a queued database promise in another request's context and hang.
export function runWithRequestPrisma(next: () => void): void {
  if (!tursoUrl || !LibSqlAdapter) { next(); return; }
  const adapter = new LibSqlAdapter({ url: tursoUrl, authToken: process.env.TURSO_AUTH_TOKEN });
  requestClients.run(new PrismaClientConstructor({ adapter }), next);
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = requestClients.getStore() ?? localClient;
    if (!client) throw new Error("Database access requires a request context.");
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
