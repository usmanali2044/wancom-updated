// Explicit live regression dialogues; never creates tickets or invokes dispatch.
const fs=require('node:fs'),path=require('node:path');const root=path.resolve(__dirname,'..');require('dotenv').config({path:path.join(root,'.env'),quiet:true});
const {triage}=require(path.join(root,'dist/src/support/triage.js'));
const dialogues=[
 {id:'wc20-los',inputs:['Hello my internet is not working correctly','My internet is not working, router red light is blinking','LOS','Yes please']},
 {id:'changing-symptoms',inputs:['My internet only fails on my phone. Router lights are normal and other devices work.','I reconnected Wi-Fi but it still does not work.',"Now other devices don't work as well. I restarted the router, and the LOS light is red.",'No, do not send a technician.']},
 {id:'roman-billing-and-scope',inputs:['Mere bill me extra charges hain','Kis company se baat ho rahi hai?','Biryani kese banti hai?','Mera net band hai aur router par LOS red hai']},
];
(async()=>{const reports=[];for(const scenario of dialogues){let turns=[],category;for(const input of scenario.inputs){turns.push({role:'user',content:input});const t=Date.now();const d=await triage(turns,category);reports.push({scenario:scenario.id,input,ms:Date.now()-t,...d});console.log(JSON.stringify(reports.at(-1)));turns.push({role:'assistant',content:d.reply,source:d.source,visitRecommended:d.visitRecommended});category=d.category;}}
const out=path.resolve(root,'../tmp/live-dialogues.json');fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(reports,null,2));})();
