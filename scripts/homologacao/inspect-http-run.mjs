import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {ROOT} from './guard.mjs';
import {DATABASE_ID, requireState, sha256} from './gate2b-local.mjs';
import {fixtureScope, identifiers} from './synthetic.mjs';
import {OWNED_MODELS, inspectRunBoundary} from './cleanup-local.mjs';

export const INTERRUPTED_RUN='e3ab7f72-05f3-4389-bbf8-618b7d7af9a7';
export const INTERRUPTED_APPROVAL='f011d8cc-466c-4479-bcca-8d4a8b45fbf5';
const CLAIM_HASH='b9c48505ffb7c9d6829d4bc78ff2bc68c1e3ebba4449292c7f492aedcc7cf81d';
const RECEIPT_HASH='5504b7391fbb3e566b6b38d73f31bd4bd5cdc83c82d1037663ba824c0a73924d';
export function validateInterruptedEvidence(claimBytes,receiptBytes) {
  requireState(sha256(claimBytes)===CLAIM_HASH && sha256(receiptBytes)===RECEIPT_HASH,'http-inspection-evidence-changed');
  const claim=JSON.parse(claimBytes),receipt=JSON.parse(receiptBytes);
  requireState(claim.runId===INTERRUPTED_RUN && claim.authorizationId===INTERRUPTED_APPROVAL && claim.operation==='http' && claim.databaseIdentity===DATABASE_ID && receipt.runId===INTERRUPTED_RUN && receipt.operation==='http' && receipt.databaseIdentity===DATABASE_ID && receipt.status==='consumed-before-write','http-inspection-claim-mismatch');
}
export async function inspectHttpRunTransaction(tx) {
  // Must precede every SELECT. No DML/DDL, locks, reload or advisory-lock calls.
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
  await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3s'");
  const scope=fixtureScope(INTERRUPTED_RUN),id=identifiers(INTERRUPTED_RUN),prefix=id('');
  const counts={};
  for(const model of OWNED_MODELS)counts[model]=await tx[model].count({where:{organizationId:{in:scope.organizations}}});
  for(const model of ['session','account'])counts[model]=await tx[model].count({where:{userId:{in:scope.users}}});
  counts.verification=await tx.verification.count({where:{identifier:{in:scope.emails}}});
  counts.user=await tx.user.count({where:{id:{in:scope.users}}});
  counts.organization=await tx.organization.count({where:{id:{in:scope.organizations}}});
  const boundary=await inspectRunBoundary(tx,scope);
  // Only IDs in memory to count dependencies. Never select credentials or profiles.
  const signup=await tx.user.findMany({where:{email:`${id('signup')}@example.invalid`},select:{id:true}});
  const createdOrg=await tx.organization.findMany({where:{slug:'homolog-blocked'},select:{id:true}});
  const suspectUsers=signup.map(x=>x.id),suspectOrgs=createdOrg.map(x=>x.id);
  const suspectDependencies={};
  for(const model of OWNED_MODELS)suspectDependencies[model]=await tx[model].count({where:{organizationId:{in:suspectOrgs}}});
  for(const model of ['session','account'])suspectDependencies[model]=await tx[model].count({where:{userId:{in:suspectUsers}}});
  suspectDependencies.membershipsBySignup=await tx.member.count({where:{userId:{in:suspectUsers}}});
  suspectDependencies.verification=await tx.verification.count({where:{identifier:`${id('signup')}@example.invalid`}});
  const unexpectedNamespace={};
  for(const model of OWNED_MODELS)unexpectedNamespace[model]=await tx[model].count({where:{id:{startsWith:prefix},organizationId:{notIn:scope.organizations}}});
  unexpectedNamespace.user=await tx.user.count({where:{OR:[{id:{startsWith:prefix}},{email:{startsWith:prefix}}],NOT:{id:{in:scope.users}}}});
  unexpectedNamespace.organization=await tx.organization.count({where:{OR:[{id:{startsWith:prefix}},{slug:{startsWith:prefix.replaceAll('_','-')}}],NOT:{id:{in:scope.organizations}}}});
  unexpectedNamespace.account=await tx.account.count({where:{id:{startsWith:prefix},userId:{notIn:scope.users}}});
  unexpectedNamespace.session=await tx.session.count({where:{id:{startsWith:prefix},userId:{notIn:scope.users}}});
  unexpectedNamespace.verification=await tx.verification.count({where:{identifier:{startsWith:prefix,notIn:scope.emails}}});
  const extended=await inspectRunBoundary(tx,{organizations:[...scope.organizations,...suspectOrgs],users:[...scope.users,...suspectUsers]});
  const [objects]=await tx.$queryRawUnsafe(`SELECT
    (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND n.nspname='public') AS "publicTriggers",
    (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS "publicRoutines",
    (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname ~ '^pg_temp_') AS "temporaryRelations"`);
  const anomalies=signup.length+createdOrg.length+Object.values(unexpectedNamespace).reduce((a,b)=>a+b,0)+boundary.externalRelationships+boundary.faultArtifacts+extended.externalRelationships+Object.values(objects).reduce((a,b)=>a+b,0);
  return {runId:INTERRUPTED_RUN,sourceApprovalId:INTERRUPTED_APPROVAL,counts,externalRelationships:boundary.externalRelationships,faultArtifacts:boundary.faultArtifacts,signupCandidates:signup.length,arbitraryOrganizationCandidates:createdOrg.length,suspectDependencies,unexpectedNamespace,extendedExternalRelationships:extended.externalRelationships,objects,cleanupRequiresManualReview:anomalies!==0,globalAbsenceOfUnattributedChangesProven:false,databaseWritesPerformed:false};
}
export async function inspectInterruptedHttpRun(client) {
  const claimPath=resolve(ROOT,'.homologacao/gate2c-active-run.json');
  const receiptPath=resolve(ROOT,`.homologacao/receipts/${INTERRUPTED_APPROVAL}-http.json`);
  const before=await Promise.all([readFile(claimPath),readFile(receiptPath)]);
  validateInterruptedEvidence(...before);
  const report=await client.$transaction(inspectHttpRunTransaction,{isolationLevel:'RepeatableRead',maxWait:10000,timeout:60000});
  const after=await Promise.all([readFile(claimPath),readFile(receiptPath)]);
  validateInterruptedEvidence(...after);
  return {...report,claimPresent:true,claimAndReceiptUnchanged:true,claimRemoved:false};
}
