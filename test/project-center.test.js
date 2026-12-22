import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID,randomBytes } from 'node:crypto';
import { QUOTE_PHONE_CONSENT } from '../lib/contactPhone.js';
import { PGlite } from '@electric-sql/pglite';
import { createBusinessHandler } from '../api/business.js';
import { createRequestHandler } from '../api/requests.js';
import { changePilotPublication } from '../lib/pilotMarketplace.js';
import { digest } from '../lib/businessAdmin.js';
import { CUSTOMER_CONSENT,PILOT_CONSENT } from '../lib/quotePolicy.js';
import { priceQuote } from '../lib/commercialPricing.js';
const origin='https://bravo.example.test';
process.env.BRAVO_WEBAUTHN_ORIGIN=origin;process.env.BRAVO_WEBAUTHN_RP_ID='bravo.example.test';
const A='4d5f8b63-d49f-4a41-9e10-5a66ba211001',B='4d5f8b63-d49f-4a41-9e10-5a66ba211002',SA='a11c0001-2c77-4d3c-8c10-000000000001',SB='b05c0001-2c77-4d3c-8c10-000000000001';
const headers={origin,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.97'};
const migration=n=>readFileSync(new URL('../db/migrations/'+n,import.meta.url),'utf8');
const res=()=>({code:0,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(code){this.code=code;return this},json(body){this.body=body;return this}});
const line=(over={})=>({description:'Vidrio a medida',unit:'m²',quantity:'1.250',unitPrice:'1599.99',...over});
test('Project Center: attachments, installations, delivery, isolation and audit',async t=>{
 const db=new PGlite();
 try{
  for(const n of ['003_bravo_partners.sql','004_bravo_admin_passkeys.sql','005_bravo_pilot_marketplace.sql','006_bravo_business_center.sql','007_bravo_customer_center.sql','008_bravo_commercial_engine.sql','009_bravo_project_center.sql','009_bravo_project_center.sql'])await db.exec(migration(n));
  await db.exec(migration('012_bravo_contact_phones.sql'));
  const sql=async(strings,...values)=>(await db.query(strings.reduce((a,s,i)=>a+s+(i<values.length?'$'+(i+1):''),''),values)).rows;
  const customerHandler=createRequestHandler(()=>sql),providerHandler=createBusinessHandler(()=>sql);
  const call=async(side,body,cookie='',extra={})=>{const r=res();await (side==='customer'?customerHandler:providerHandler)({method:'POST',query:side==='customer'?{customer:'1'}:{},headers:{...headers,cookie,...extra},body},r);return r};
  const customer=(body,cookie,extra)=>call('customer',body,cookie,extra),provider=(body,cookie,extra)=>call('provider',body,cookie,extra);
  const token=()=>randomBytes(32).toString('base64url');
  const createCustomer=async()=>{
   const id=randomUUID(),secret=token();
   await sql`INSERT INTO bravo_customers(id,credential_id,public_key) VALUES(${id}::uuid,${id},decode('00','hex'))`;
   await sql`INSERT INTO bravo_customer_sessions(token_hash,customer_id,expires_at) VALUES(${digest(secret)},${id}::uuid,now()+interval '8 hours')`;
   return {id,cookie:'__Host-bravo_customer_session='+secret};
  };
  const createProvider=async partner=>{
   const id=randomUUID(),secret=token();
   await sql`INSERT INTO bravo_business_invites(id,partner_id,label,token_hash,created_by,expires_at,consumed_at) VALUES(${id}::uuid,${partner}::uuid,'Prueba',${digest(token())},'test',now()+interval '1 hour',now())`;
   await sql`INSERT INTO bravo_business_members(id,partner_id,label,credential_id,public_key) VALUES(${id}::uuid,${partner}::uuid,'Prueba',${id},decode('00','hex'))`;
   await sql`INSERT INTO bravo_business_sessions(token_hash,member_id,expires_at) VALUES(${digest(secret)},${id}::uuid,now()+interval '8 hours')`;
   return {id,cookie:'__Host-bravo_business_session='+secret};
  };
  await changePilotPublication(sql,{partnerId:A,publish:true,actor:'test'});await changePilotPublication(sql,{partnerId:B,publish:true,actor:'test'});
  const cA=await createCustomer(),cB=await createCustomer(),pA=await createProvider(A),pB=await createProvider(B);
  const request=async(service,c,account=true)=>{
   const r=res();await customerHandler({method:'POST',headers:{...headers,cookie:c.cookie},body:{serviceId:service,contactPhone:'8112345678',phoneConsentVersion:QUOTE_PHONE_CONSENT,contactEmail:randomUUID()+'@example.test',goal:'Cotizar proyecto de prueba',details:'Prueba aislada',clientRequestId:randomUUID(),consent:true,consentVersion:account?CUSTOMER_CONSENT:PILOT_CONSENT,accountQuote:account}},r);assert.equal(r.code,201,JSON.stringify(r.body));return r.body.requestId;
  };
  const leadA=await request(SA,cA),leadB=await request(SB,cB),guest=await request(SA,cA,false),leadOther=await request(SA,cB);
  const send=(id=leadA,over={})=>({action:'quote-send',id,clientOperationId:randomUUID(),items:[line()],validityDays:15,terms:'Incluye instalación.',...over});
  const view=id=>({action:'commercial-view',id});
  const pc=r=>{assert.equal(r.code,200,JSON.stringify(r.body));return r.body.projectCenter};
  const action=(a,over={})=>({action:a,id:leadA,clientOperationId:randomUUID(),...over});
  const pv=action('project-view');
  const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');
  const attachment=(over={})=>action('project-evidence-add',{filename:'plano.pdf',mime:'application/pdf',category:'plan',description:'Plano',content:pdf,...over});
  const schedule=(over={})=>action('project-installation-create',{kind:'installation',title:'Instalar cancel',scheduledAt:new Date(Date.now()+3600000).toISOString(),note:'Visita',...over});
  let file,task,upload;
  await t.test('empty and idempotent migration, accepted quote required; tenant scope and cookies enforced',async()=>{
   assert.equal((await sql`SELECT count(*)::int AS n FROM bravo_project_evidence`)[0].n,0);
   assert.equal((await provider(pv,pA.cookie)).code,404);
   const q=await provider(send(),pA.cookie);assert.equal(q.code,200,JSON.stringify(q.body));
   const accepted=await customer({action:'quote-accept',id:leadA,quoteId:q.body.commercial.quotes[0].id,confirm:true},cA.cookie);assert.equal(accepted.code,200);
   assert.equal(pc(await provider(pv,pA.cookie)).evidence.length,0);
   assert.equal((await customer(pv,'')).code,401);
   assert.equal((await provider(pv,pB.cookie)).code,404);
   assert.equal((await customer(pv,cB.cookie)).code,404);
   assert.equal((await provider({...pv,id:guest},pA.cookie)).code,404);
   assert.equal((await provider({...pv,id:leadOther},pA.cookie)).code,404);
   assert.equal((await customer(attachment(),cA.cookie)).code,403);
   assert.equal((await provider(attachment(),pB.cookie)).code,404);
   assert.equal((await provider(attachment(),pA.cookie,{origin:'https://invalid.test'})).code,403);
  });
  await t.test('file validation, private retrieval, immutable metadata, quota and replay',async()=>{
   for(const invalid of [{filename:'fake.svg'},{filename:'../x.pdf'},{mime:'text/html'},{content:'AAAA'},{content:pdf+'='},{content:Buffer.alloc(524289,1).toString('base64')}]){
    assert.equal((await provider(attachment(invalid),pA.cookie)).code,400);
   }
   upload=attachment();const model=pc(await provider(upload,pA.cookie));file=model.evidence[0];assert.equal(model.evidence.length,1);assert.equal(file.filename,'plano.pdf');
   assert.equal(pc(await provider(upload,pA.cookie)).evidence.length,1);
   assert.equal((await provider({...upload,description:'Modificado'},pA.cookie)).code,409);
   assert.equal(Object.hasOwn(pc(await customer(pv,cA.cookie)).evidence[0],'content'),false);
   const get=action('project-evidence-get',{evidenceId:file.id});
   const r=await customer(get,cA.cookie);assert.equal(r.code,200);assert.equal(Buffer.from(r.body.file.content,'base64').toString('base64'),pdf);
   assert.equal((await customer(get,cB.cookie)).code,404);
   assert.equal((await provider(get,pB.cookie)).code,404);
   assert.equal((await provider({...get,evidenceId:randomUUID()},pA.cookie)).code,404);
   const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzgAAAABJRU5ErkJggg==';
   assert.equal(pc(await provider(attachment({filename:'foto.png',mime:'image/png',content:png,category:'progress'}),pA.cookie)).evidence.length,2);
   // Real successful larger body passes only the provider upload route.
   const large=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(40000,32),Buffer.from('%%EOF')]).toString('base64');
   assert.equal(pc(await provider(attachment({content:large}),pA.cookie)).evidence.length,3);
   assert.equal((await provider({...pv,garbage:'x'.repeat(33000)},pA.cookie)).code,400);
   for(let i=3;i<8;i++)assert.equal(pc(await provider(attachment(),pA.cookie)).evidence.length,i+1);
   assert.equal((await provider(attachment(),pA.cookie)).code,409);
  });
  await t.test('provider agenda with valid transitions, notes and role separation',async()=>{
   assert.equal((await customer(schedule(),cA.cookie)).code,403);
   assert.equal((await provider(schedule({scheduledAt:'2020-01-01T00:00:00.000Z'}),pA.cookie)).code,400);
   const payload=schedule();task=pc(await provider(payload,pA.cookie)).installations[0];
   assert.equal(pc(await provider(payload,pA.cookie)).installations.length,1);
   assert.equal(pc(await customer(pv,cA.cookie)).installations[0].id,task.id);
   const update=(status,note='')=>action('project-installation-update',{installationId:task.id,status,note});
   assert.equal((await provider(update('completed'),pA.cookie)).code,409);
   assert.equal((await provider(update('cancelled'),pA.cookie)).code,400);
   assert.equal((await provider(update('in_progress'),pB.cookie)).code,404);
   assert.equal((await provider({...update('in_progress'),installationId:randomUUID()},pA.cookie)).code,409);
   const start=update('in_progress','En sitio');
   assert.equal(pc(await provider(start,pA.cookie)).installations[0].status,'in_progress');
   assert.equal(pc(await provider(start,pA.cookie)).installations[0].status,'in_progress');
  });
  await t.test('delivery requires completion, no open installation, explicit customer acceptance; immutable afterward',async()=>{
   const review=(decision='accepted',note='')=>action('project-delivery-review',{decision,note,confirm:true});
   assert.equal((await customer(review(),cA.cookie)).code,409);
   assert.equal((await provider(review(),pA.cookie)).code,403);
   for(const stage of ['planning','in_progress','ready','completed'])assert.equal((await provider({action:'project-stage',id:leadA,stage},pA.cookie)).code,200);
   assert.equal((await customer(review(),cA.cookie)).code,409);
   assert.equal((await provider(schedule(),pA.cookie)).code,409);
   assert.equal((await customer(review('observed'),cA.cookie)).code,400);
   assert.equal(pc(await customer(review('observed','Falta terminar instalación'),cA.cookie)).reviews[0].decision,'observed');
   assert.equal(pc(await provider(action('project-installation-update',{installationId:task.id,status:'completed'}),pA.cookie)).installations[0].status,'completed');
   assert.equal((await customer({...review(),confirm:false},cA.cookie)).code,400);
   assert.equal((await customer(review(),cB.cookie)).code,404);
   const accept=review();const final=pc(await customer(accept,cA.cookie));assert.ok(final.delivery_confirmed_at);assert.equal(final.reviews.length,2);
   assert.equal(pc(await customer(accept,cA.cookie)).reviews.length,2);
   assert.equal((await customer(review('observed','Otra'),cA.cookie)).code,409);
   assert.equal((await provider(attachment(),pA.cookie)).code,409);
   assert.equal(final.timeline.filter(x=>x.event==='delivery_accepted').length,1);
   assert.equal(final.timeline.filter(x=>x.event==='installation_started').length,1);
   assert.equal(final.timeline.filter(x=>x.event==='evidence_added').length,8);
  });
  await t.test('suspension retains customer history and revocation denies access',async()=>{
   await changePilotPublication(sql,{partnerId:A,publish:false,actor:'test'});
   assert.equal(pc(await customer(pv,cA.cookie)).active,false);
   assert.equal((await provider(pv,pA.cookie)).code,401);
   await sql`UPDATE bravo_customers SET revoked_at=now() WHERE id=${cA.id}::uuid`;
   assert.equal((await customer(pv,cA.cookie)).code,401);
  });
 }finally{await db.close()}
});
