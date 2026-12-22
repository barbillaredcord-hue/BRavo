import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { QUOTE_PHONE_CONSENT } from '../lib/contactPhone.js';
import { PGlite } from '@electric-sql/pglite';
import { createSearchHandler } from '../api/search.js';
import { createRequestHandler } from '../api/requests.js';
import { changePilotPublication,listPilotAdmin,pilotSchemaReady } from '../lib/pilotMarketplace.js';
import { PILOT_CONSENT } from '../lib/quotePolicy.js';

const origin='https://bravo.example.test';
process.env.BRAVO_WEBAUTHN_ORIGIN=origin;
const migration=name=>readFileSync(new URL('../db/migrations/'+name,import.meta.url),'utf8');
const res=()=>({code:0,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(code){this.code=code;return this},json(body){this.body=body;return this}});
const ALUXOR='4d5f8b63-d49f-4a41-9e10-5a66ba211001';
const BOSQUE='4d5f8b63-d49f-4a41-9e10-5a66ba211002';
const SERVICE='a11c0001-2c77-4d3c-8c10-000000000001';
const EXTERNAL='eeee0000-1234-4234-8234-000000000001';
const headers={origin,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.10'};
const valid=(over={})=>({serviceId:SERVICE,clientRequestId:randomUUID(),contactPhone:'8112345678',phoneConsentVersion:QUOTE_PHONE_CONSENT,contactEmail:'pilot@example.test',goal:'Cotizar cancel de baño',details:'Medidas aproximadas',consent:true,consentVersion:PILOT_CONSENT,...over});
test('pilot HTTP handlers and migration with real embedded PostgreSQL',async t=>{
 const db=new PGlite();
 try{
  await db.exec(migration('003_bravo_partners.sql'));
  await db.exec(migration('004_bravo_admin_passkeys.sql'));
  await db.exec(migration('005_bravo_pilot_marketplace.sql'));
  await db.exec(migration('005_bravo_pilot_marketplace.sql')); // idempotent, no duplicate seeds
  await db.exec(migration('006_bravo_business_center.sql'));
  await db.exec(migration('007_bravo_customer_center.sql'));
  await db.exec(migration('012_bravo_contact_phones.sql'));
  const sql=async(strings,...values)=>{const statement=strings.reduce((acc,part,i)=>acc+part+(i<values.length?'$'+(i+1):''),'');return (await db.query(statement,values)).rows};
  const search=createSearchHandler(()=>sql),quotes=createRequestHandler(()=>sql);
  const get=async query=>{const r=res();await search({method:'GET',query},r);return r};
  const post=async(body=valid(),h=headers)=>{const r=res();await quotes({method:'POST',headers:h,body},r);return r};
  await t.test('migration creates two drafts, six inactive services and no public catalog entries',async()=>{
   assert.ok(await pilotSchemaReady(sql));
   const pilots=await listPilotAdmin(sql);assert.equal(pilots.length,2);assert.ok(pilots.every(p=>p.status==='draft'&&!p.published_at&&!p.quotes_enabled&&p.service_count===3));
   assert.deepEqual((await get({catalog:'1'})).body.partners,[]);
   assert.equal((await post()).code,403);
  });
  await t.test('publish only an explicit registered pilot and expose correctly labeled real services',async()=>{
   assert.equal(await changePilotPublication(sql,{partnerId:EXTERNAL,publish:true,actor:'admin@example.test'}),null);
   assert.ok(await changePilotPublication(sql,{partnerId:ALUXOR,publish:true,actor:'admin@example.test'}));
   assert.equal(await changePilotPublication(sql,{partnerId:ALUXOR,publish:true,actor:'admin@example.test'}),null);
   const result=await get({catalog:'1'});assert.equal(result.code,200);assert.equal(result.body.partners.length,1);
   const p=result.body.partners[0];assert.equal(p.display_name,'ALUXOR');assert.equal(p.profile_type,'pilot');assert.equal(p.website_url,null);assert.equal(p.quotes_enabled,true);assert.equal(p.services.length,3);
   assert.equal((await get({catalog:'1',id:BOSQUE})).code,404);
   const found=await get({q:'canceles de baño aluminio'});assert.ok(found.body.results.some(r=>r.source==='pilot'&&r.partner_id===ALUXOR&&r.quotes_enabled));
  });
  await t.test('reject no consent, forged origins, non-pilot service, invalid body, and no trusted edge IP',async()=>{
   assert.equal((await post(valid({consent:false}))).code,400);
   for(const contactPhone of [undefined,'123','+52123','abc','<script>1234567890</script>'])assert.equal((await post(valid({contactPhone}))).code,400);
   assert.equal((await post(valid({phoneConsentVersion:undefined}))).code,400);
   assert.equal((await post(valid(),{...headers,origin:'https://other.example.test'})).code,403);
   assert.equal((await post(valid({serviceId:EXTERNAL}))).code,403);
   assert.equal((await post(valid({goal:'a'.repeat(201)}))).code,400);
   assert.equal((await post(valid(),{origin,'content-type':'application/json'})).code,503);
  });
  await t.test('actual lead insert uses server-selected partner and service, idempotency and consent',async()=>{
   const b=valid({business:'FAKE',category:'FAKE',status:'Cerrada',partnerId:BOSQUE});
   const r=await post(b);assert.equal(r.code,201);assert.equal(r.headers['Cache-Control'],'no-store');
   const retry=await post(b);assert.equal(retry.code,200);assert.equal(retry.body.requestId,r.body.requestId);
   const rows=await sql`SELECT business,category,need,status,partner_id,service_id,consent_version,consented_at FROM bravo_requests`;
   assert.equal(rows.length,1);assert.deepEqual({...rows[0],consented_at:Boolean(rows[0].consented_at)},{business:'ALUXOR',category:'Construcción',need:'Canceles de baño',status:'Nueva',partner_id:ALUXOR,service_id:SERVICE,consent_version:PILOT_CONSENT,consented_at:true});
   const stored=await sql`SELECT contact_phone,phone_consent_version,phone_consented_at FROM bravo_requests`;
   assert.equal(stored[0].contact_phone,'+528112345678');assert.equal(stored[0].phone_consent_version,QUOTE_PHONE_CONSENT);assert.ok(stored[0].phone_consented_at);
   assert.equal((await post({...b,contactPhone:'8187654321'})).code,429);
   assert.ok(!JSON.stringify((await get({catalog:'1'})).body).includes(stored[0].contact_phone));
   const limitKeys=await sql`SELECT scope_key FROM bravo_quote_limits`;
   assert.ok(limitKeys.every(r=>!r.scope_key.includes('pilot@example.test')&&!r.scope_key.includes('192.0.2.10')));
  });
  await t.test('per-email and per-IP limits are enforced atomically',async()=>{
   assert.equal((await post(valid())).code,201);assert.equal((await post(valid())).code,201);assert.equal((await post(valid())).code,429);
   for(let i=0;i<6;i++)assert.equal((await post(valid({contactEmail:'other'+i+'@example.test'}))).code,201);
   assert.equal((await post(valid({contactEmail:'other-last@example.test'}))).code,429);
   const counts=await sql`SELECT used FROM bravo_quote_limits WHERE scope_key LIKE 'ip:%'`;assert.equal(counts[0].used,10);
  });
  await t.test('suspension immediately removes catalog and blocks new leads; audit persisted',async()=>{
   assert.ok(await changePilotPublication(sql,{partnerId:ALUXOR,publish:false,actor:'admin@example.test'}));
   assert.deepEqual((await get({catalog:'1'})).body.partners,[]);
   assert.equal((await post(valid(),{...headers,'x-vercel-forwarded-for':'192.0.2.11'})).code,403);
   const audits=await sql`SELECT event FROM bravo_pilot_audit ORDER BY created_at,id`;assert.equal(audits.length,2);assert.deepEqual(new Set(audits.map(x=>x.event)),new Set(['published','suspended']));
  });
 }finally{await db.close()}
});
