// Explicit opt-in live inference evaluation; synthetic data only, no DB writes/dispatch.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');require('dotenv').config({path:process.env.LIVE_ENV_FILE||path.join(root,'.env'),quiet:true});
const {triage}=require(path.join(root,'dist/src/support/triage.js'));
const cases=require('./live-support-cases.cjs').filter(c=>!process.env.LIVE_CASE_FILTER||c.id.includes(process.env.LIVE_CASE_FILTER));
const original=global.fetch;let attempts=[];
global.fetch=async(...args)=>{const r=await original(...args);let body;try{body=await r.clone().json()}catch{}attempts.push({http:r.status,content:body?.choices?.[0]?.message?.content});return r;};
(async()=>{const results=[];for(const c of cases){attempts=[];const start=Date.now();const d=await triage(c.turns,undefined,c.account);const errors=[];
 if(c.noticeReason){if(d.source!=='notice'||d.reason!==c.noticeReason)errors.push('unexpected_visit_ack:'+d.reason);}else if(d.source!=='model')errors.push('not_model:'+d.reason);if(d.category!==c.category)errors.push('category:'+d.category);if(d.visit!==c.visit)errors.push('visit:'+d.visit);if(c.require&&!c.require.test(d.reply))errors.push('missing_required_guidance');if(c.forbid?.test(d.reply))errors.push('bad_reply');
 if(c.recommend!==undefined&&d.visitRecommended!==c.recommend)errors.push('recommendation:'+d.visitRecommended);
 const row={id:c.id,pass:!errors.length,errors,ms:Date.now()-start,...d,attempts};results.push(row);const partial=process.env.LIVE_REPORT||path.resolve(root,'../tmp/live-support-report.json');fs.mkdirSync(path.dirname(partial),{recursive:true});fs.writeFileSync(partial,JSON.stringify(results,null,2));console.log(JSON.stringify({id:c.id,pass:row.pass,errors,source:d.source,reply:d.reply,ms:row.ms}));if(results.slice(-3).length===3&&results.slice(-3).every(r=>r.reason==='provider_timeout')){console.log('Stopped after 3 consecutive provider timeouts');break;}
 }
 const out=process.env.LIVE_REPORT||path.resolve(root,'../tmp/live-support-report.json');fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(results,null,2));console.log(JSON.stringify({total:results.length,passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).length,report:out}));process.exitCode=results.some(r=>!r.pass)?1:0;
})().catch(e=>{console.error(e.message);process.exitCode=1;});
