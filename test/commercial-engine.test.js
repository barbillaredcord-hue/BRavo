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
test('pricing uses exact cents and half-up rounding, rejects malformed values and oversized totals',()=>{
 const result=priceQuote([line(),line({quantity:'0.005',unitPrice:'1.00'})]);
 assert.equal(result.items[0].amount_cents,199999);assert.equal(result.items[1].amount_cents,1);assert.equal(result.total_cents,200000);
 for(const invalid of [line({quantity:'0'}),line({quantity:'1e3'}),line({quantity:'1.0001'}),line({unitPrice:'-1.00'}),line({unitPrice:12}),line({unitPrice:'1.001'}),line({description:''}),line({quantity:'9999',unitPrice:'999999.99'})])assert.throws(()=>priceQuote([invalid]),{status:400});
 assert.throws(()=>priceQuote([]),{status:400});assert.throws(()=>priceQuote(Array(31).fill(line())),{status:400});assert.throws(()=>priceQuote([line({unitPrice:'0.00'})]),{status:400});
});
test('Commercial Engine: PostgreSQL tenant isolation, immutable offers, decisions and project state machine',async t=>{
 const db=new PGlite();
 try{
  for(const n of ['003_bravo_partners.sql','004_bravo_admin_passkeys.sql','005_bravo_pilot_marketplace.sql','006_bravo_business_center.sql','007_bravo_customer_center.sql','008_bravo_commercial_engine.sql','008_bravo_commercial_engine.sql'])await db.exec(migration(n));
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
  let quote1,quote2,quote3,accepted,payload;
  const ok=r=>{assert.equal(r.code,200,JSON.stringify(r.body));return r.body.commercial};
  await t.test('empty migration, no guest or cross-tenant commercial read/write, strict request origin',async()=>{
   assert.equal((await sql`SELECT count(*)::int AS n FROM bravo_commercial_quotes`)[0].n,0);
   assert.equal((await customer(view(leadA),'')).code,401);
   assert.equal((await provider(view(leadA),pB.cookie)).code,404);
   assert.equal((await customer(view(leadA),cB.cookie)).code,404);
   assert.equal((await provider(view(guest),pA.cookie)).code,404);
   assert.equal((await provider(send(leadB),pA.cookie)).code,404);
   assert.equal((await customer(send(),cA.cookie)).code,403);
   assert.equal((await provider(send(),pA.cookie,{origin:'https://invalid.test'})).code,403);
  });
  await t.test('server-derived immutable quote totals and idempotency, one offer per request',async()=>{
   payload=send(leadA,{total_cents:1,currency:'USD',partnerId:B,customerId:cB.id});
   const f=ok(await provider(payload,pA.cookie));quote1=f.quotes[0];assert.equal(quote1.total_cents,199999);assert.equal(quote1.currency,'MXN');assert.equal(quote1.status,'sent');assert.equal(quote1.version,1);
   assert.equal(ok(await provider(payload,pA.cookie)).quotes[0].id,quote1.id);
   assert.equal((await provider({...payload,terms:'alterado'},pA.cookie)).code,409);
   assert.equal((await provider(send(),pA.cookie)).code,409);
   assert.equal(ok(await customer(view(leadA),cA.cookie)).quotes[0].id,quote1.id);
   assert.equal(ok(await customer(view(leadOther),cB.cookie)).quotes.length,0);
  });
  await t.test('only the owning customer may decide, rejection recorded, revisions retain original offer',async()=>{
   const decide={action:'quote-reject',id:leadA,quoteId:quote1.id,confirm:true};
   assert.equal((await provider(decide,pA.cookie)).code,403);
   assert.equal((await customer(decide,cB.cookie)).code,404);
   assert.equal((await customer({...decide,confirm:false},cA.cookie)).code,400);
   assert.equal(ok(await customer(decide,cA.cookie)).quotes[0].status,'rejected');
   quote2=ok(await provider(send(leadA,{items:[line({quantity:'2.0'})]}),pA.cookie)).quotes[0];
   assert.equal(quote2.version,2);
   assert.equal(ok(await customer(view(leadA),cA.cookie)).quotes.find(q=>q.id===quote1.id).total_cents,199999);
   assert.equal((await customer({action:'quote-accept',id:leadA,quoteId:quote1.id,confirm:true},cA.cookie)).code,409);
  });
  await t.test('expired offers cannot be accepted and may be withdrawn before new revision',async()=>{
   await sql`UPDATE bravo_commercial_quotes SET created_at=now()-interval '2 days',valid_until=now()-interval '1 day' WHERE id=${quote2.id}::uuid`;
   assert.equal(ok(await customer(view(leadA),cA.cookie)).quotes[0].status,'expired');
   assert.equal((await customer({action:'quote-accept',id:leadA,quoteId:quote2.id,confirm:true},cA.cookie)).code,409);
   assert.equal(ok(await provider({action:'quote-withdraw',id:leadA,quoteId:quote2.id,confirm:true},pA.cookie)).quotes[0].status,'withdrawn');
   quote3=ok(await provider(send(leadA,{items:[line({unitPrice:'2500.00'})]}),pA.cookie)).quotes[0];
   assert.equal(quote3.version,3);
  });
  await t.test('acceptance creates exactly one project and audit atomically, prevents more budgets',async()=>{
   const action={action:'quote-accept',id:leadA,quoteId:quote3.id,confirm:true};
   const f=ok(await customer(action,cA.cookie));accepted=f.project;
   assert.equal(f.quotes[0].status,'accepted');assert.equal(accepted.stage,'accepted');assert.equal(accepted.quote_id,quote3.id);
   assert.equal(ok(await customer(action,cA.cookie)).project.id,accepted.id);
   assert.equal((await provider(send(),pA.cookie)).code,409);
   assert.equal((await provider({action:'quote-withdraw',id:leadA,quoteId:quote3.id,confirm:true},pA.cookie)).code,409);
   const count=await sql`SELECT count(*)::int AS n FROM bravo_commercial_projects WHERE request_id=${leadA}`;assert.equal(count[0].n,1);
  });
  await t.test('project stage transitions only forward one step and only assigned provider',async()=>{
   const stage=(stage,note='')=>({action:'project-stage',id:leadA,stage,note});
   assert.equal((await provider(stage('completed'),pA.cookie)).code,409);
   assert.equal((await customer(stage('planning'),cA.cookie)).code,403);
   assert.equal((await provider(stage('planning'),pB.cookie)).code,404);
   for(const name of ['planning','in_progress','ready','completed']){
    const f=ok(await provider(stage(name,'Avance de prueba'),pA.cookie));assert.equal(f.project.stage,name);assert.equal(ok(await customer(view(leadA),cA.cookie)).project.stage,name);
   }
   assert.equal((await provider(stage('planning'),pA.cookie)).code,409);
   assert.equal((await sql`SELECT status FROM bravo_requests WHERE id=${leadA}`)[0].status,'Cerrada');
   const timeline=ok(await customer(view(leadA),cA.cookie)).timeline;
   assert.equal(timeline.filter(x=>x.event==='quote_accepted').length,1);
   assert.equal(timeline.filter(x=>x.event==='project_stage').length,4);
  });
  await t.test('suspension and revocation preserve customer history but block further commercial mutations',async()=>{
   const offer=ok(await provider(send(leadB),pB.cookie)).quotes[0];
   await changePilotPublication(sql,{partnerId:B,publish:false,actor:'test'});
   assert.equal(ok(await customer(view(leadB),cB.cookie)).active,false);
   assert.equal((await customer({action:'quote-accept',id:leadB,quoteId:offer.id,confirm:true},cB.cookie)).code,409);
   assert.equal((await provider(view(leadB),pB.cookie)).code,401);
   await sql`UPDATE bravo_customers SET revoked_at=now() WHERE id=${cA.id}::uuid`;
   assert.equal((await customer(view(leadA),cA.cookie)).code,401);
  });
 }finally{await db.close()}
});
