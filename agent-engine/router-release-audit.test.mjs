import test from "node:test";
import assert from "node:assert/strict";
import {auditRelease} from "./router-release-audit.mjs";
test("release audit uses read-only transaction and reports unresolved payments",async()=>{
 const queries=[];let released=false;
 const pool={connect:async()=>({query:async q=>{queries.push(q);if(q.includes("current_database"))return {rows:[{payments:true,router:false,relay:false,database:"fixture"}]};if(q.includes("AS unresolved"))return {rows:[{unresolved:2}]};if(q.includes("AS approved"))return {rows:[{approved:3}]};if(q.includes("current_user"))return {rows:[{role:"reader",replica:false}]};return {rows:[]};},release:()=>{released=true;}})};
 const r=await auditRelease(pool);assert.equal(r.status,"legacy_review_required");assert.equal(r.unresolved,2);assert.equal(r.publicLaunchApproved,false);assert.match(queries[0],/READ ONLY/);assert.equal(queries.at(-1),"COMMIT");assert.ok(released);
});
