import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ROOT } from './homologacao/guard.mjs';
import { reviewedSources, parseReviewedSql, childEnvironment, DIGEST, SCHEMA_HASH, LOCK_HASH } from './homologacao/gate2b-local.mjs';

// Offline CLI operations only: validate and empty -> datamodel SQL generation.
// No deploy, database datasource, shadow database, or connection attempt.
const review=await reviewedSources();
const directory=resolve(ROOT,'.homologacao',`gate2b-offline-${randomUUID()}`);
await mkdir(directory);
const schema=resolve(directory,'schema.prisma');
await writeFile(schema,review.schema,{flag:'wx'});
await writeFile(resolve(directory,'package.json'),'{}\n',{flag:'wx'});
const env=childEnvironment('postgresql://never_connect:synthetic@127.0.0.1:1/never_connect?schema=public');
async function cli(args){return new Promise((accept,reject)=>{
  const child=spawn(process.execPath,[resolve(ROOT,'node_modules/prisma/build/index.js'),...args],{cwd:directory,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let stdout='';child.stdout.on('data',chunk=>stdout+=chunk.toString());child.stderr.resume();
  child.once('error',()=>reject(new Error('Offline Prisma CLI could not start')));
  child.once('exit',code=>code===0?accept(stdout):reject(new Error('Offline Prisma CLI failed; raw output suppressed')));
});}
await cli(['validate','--schema',schema]);
const generated=await cli(['migrate','diff','--from-empty','--to-schema-datamodel',schema,'--script']);
await writeFile(resolve(directory,'schema-expected.sql'),generated,{flag:'wx'});
// Generated SQL uses a CREATE SCHEMA statement and public-qualified identifiers.
const generatedModel=parseReviewedSql(generated.replace(/CREATE SCHEMA IF NOT EXISTS "public";/g,'').replace(/"public"\./g,''));
const canonical=value=>Array.isArray(value)?value:value && typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
assert.deepEqual(canonical(generatedModel),canonical(review.expected),'Final migration definitions must match Prisma datamodel');
const operations=[];
for(const row of review.sources){
  const sql=row.sql.toString('utf8').replace(/^\s*--.*$/gm,'');
  operations.push({name:row.name,sha256:row.sha256,createTables:[...sql.matchAll(/CREATE TABLE "(\w+)"/g)].map(m=>m[1]),addColumns:[...sql.matchAll(/ADD COLUMN\s+"(\w+)"/g)].map(m=>m[1]),indexes:[...sql.matchAll(/CREATE (UNIQUE )?INDEX "(\w+)"/g)].map(m=>({name:m[2],unique:!!m[1]})),foreignKeys:[...sql.matchAll(/ADD CONSTRAINT "(\w+)" FOREIGN KEY/g)].map(m=>m[1]),relaxesAuditUserIdNotNull:/ALTER COLUMN "userId" DROP NOT NULL/.test(sql),dropTableOrColumn:false,rowMutation:false,explicitTransaction:/\bBEGIN\b/.test(sql)});
  assert.ok(!/\b(?:DELETE|TRUNCATE|INSERT|UPDATE)\b(?!\s+CASCADE)/.test(sql.replace(/ON DELETE (CASCADE|SET NULL)|ON UPDATE CASCADE/g,'')));
  assert.ok(!/\bDROP (TABLE|COLUMN|SCHEMA|DATABASE)\b/.test(sql));
}
const report={status:'offline-review-passed',at:new Date().toISOString(),prismaVersion:'6.19.3',migrationDigest:DIGEST,schemaSha256:SCHEMA_HASH,lockSha256:LOCK_HASH,migrations:operations,finalModel:{tables:Object.keys(review.expected.tables).length,primaryKeys:Object.keys(review.expected.tables).length,explicitIndexes:Object.keys(review.expected.indexes).length,foreignKeys:Object.keys(review.expected.foreignKeys).length,columns:Object.values(review.expected.tables).reduce((n,t)=>n+Object.keys(t.columns).length,0)},schemaValidated:true,offlineFinalDefinitionsEqualPrisma:true,databaseConnections:0,migrationsExecuted:0,shadowDatabaseUsed:false,generatedSqlNeverExecuted:true,evidenceDirectory:directory};
await writeFile(resolve(ROOT,'docs/evidencias/gate2b-migrations-preparation-2026-10-12.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
