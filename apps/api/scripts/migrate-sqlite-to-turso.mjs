import { createServer } from "node:http";
import { resolve } from "node:path";
import { createClient } from "@libsql/client";
import Database from "better-sqlite3";

const sourcePath = resolve(process.argv[2] ?? "../dev.db");
const databaseUrl = process.env.TURSO_DATABASE_URL ?? "libsql://spotlight-kushal-18.aws-ap-south-1.turso.io";
const port = Number(process.env.MIGRATION_PORT ?? 43871);
const source = new Database(sourcePath, { readonly: true });
const quoteIdentifier = (value) => `"${value.replaceAll('"', '""')}"`;
const rowCounts = (db, names) => Object.fromEntries(names.map((name) => [name, db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`).get().count]));

const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spotlight database migration</title>
<style>body{font:16px system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem;color:#122635}label,input,button{display:block;width:100%;box-sizing:border-box;margin:1rem 0}input{padding:.8rem;border:1px solid #89939a;border-radius:.5rem}button{padding:.8rem;background:#d7e86b;border:0;border-radius:.5rem;font-weight:700}#result{white-space:pre-wrap}</style>
<h1>Move Spotlight data to Turso</h1>
<p>This local-only tool copies the existing SQLite schema and records to the configured Turso database. The token is sent directly to this local process and is not written to disk.</p>
<form id="form"><label for="token">Temporary Turso read/write token</label><input id="token" type="password" autocomplete="off" required><button>Run database migration</button></form>
<pre id="result" role="status"></pre>
<script>const form=document.querySelector('#form'),tokenInput=document.querySelector('#token'),result=document.querySelector('#result');form.addEventListener('submit',async event=>{event.preventDefault();result.textContent='Migrating…';try{const response=await fetch('/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:tokenInput.value})});const body=await response.json();tokenInput.value='';result.textContent=response.ok?JSON.stringify(body,null,2):body.error;}catch{tokenInput.value='';result.textContent='Migration request failed. Check the local migration terminal.';}});</script>`;

const send = (response, status, body, type = "application/json; charset=utf-8") => {
  response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  response.end(type.startsWith("text/html") ? body : JSON.stringify(body));
};

async function migrate(token) {
  if (!token.startsWith("eyJ") || token.length < 100) throw new Error("The token was not accepted. Create a new read/write Turso database token and try again.");
  const remote = createClient({ url: databaseUrl, authToken: token });
  try {
    const sourceObjects = source.prepare(`SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND type IN ('table', 'index', 'view', 'trigger') ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`).all();
    const tableNames = sourceObjects.filter((item) => item.type === "table").map((item) => item.name);
    const counts = rowCounts(source, tableNames);
    const targetState = await remote.execute(`SELECT COUNT(*) AS count FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type = 'table'`);
    if (Number(targetState.rows[0].count) !== 0) throw new Error("The Turso database already has tables. Migration stopped without changing it.");

    for (const object of sourceObjects.filter((item) => item.type === "table")) await remote.execute(object.sql);
    for (const object of sourceObjects.filter((item) => item.type !== "table")) await remote.execute(object.sql);

    const insertOrder = ["User", "Event", "PaymentOrder", "Booking", "PasswordResetCode", "SavedEvent", "_prisma_migrations"];
    const inserts = [];
    for (const table of insertOrder) {
      if (!tableNames.includes(table)) continue;
      const columns = source.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all().map((column) => column.name);
      for (const row of source.prepare(`SELECT * FROM ${quoteIdentifier(table)}`).all()) {
        inserts.push({
          sql: `INSERT INTO ${quoteIdentifier(table)} (${columns.map(quoteIdentifier).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          args: columns.map((column) => row[column]),
        });
      }
    }
    if (inserts.length) await remote.batch(inserts, "write");

    const migratedCounts = {};
    for (const table of tableNames) {
      const result = await remote.execute(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`);
      migratedCounts[table] = Number(result.rows[0].count);
      if (migratedCounts[table] !== counts[table]) throw new Error(`The row count for ${table} did not match after migration.`);
    }
    return { status: "complete", database: new URL(databaseUrl.replace(/^libsql:/, "https:")).host, records: migratedCounts };
  } finally {
    remote.close();
  }
}

const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") return send(response, 200, html, "text/html; charset=utf-8");
  if (request.method !== "POST" || request.url !== "/import") return send(response, 404, { error: "Not found." });
  let raw = "";
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 2048) return send(response, 413, { error: "Request too large." });
  }
  try {
    const { token } = JSON.parse(raw);
    const result = await migrate(token);
    console.log("Turso migration verified:", JSON.stringify(result.records));
    send(response, 200, result);
    server.close(() => source.close());
  } catch (error) {
    const message = error instanceof Error ? error.message : "Migration failed.";
    console.error("Turso migration failed:", message);
    send(response, 500, { error: message });
  }
});

server.listen(port, "127.0.0.1", () => console.log(`Local migration page: http://127.0.0.1:${port}/`));
