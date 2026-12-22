import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes,randomUUID,generateKeyPairSync,createHash,sign } from 'node:crypto';
import { encodeCBOR } from '@levischuck/tiny-cbor';
import { QUOTE_PHONE_CONSENT } from '../lib/contactPhone.js';
import { PGlite } from '@electric-sql/pglite';
import { createBusinessHandler } from '../api/business.js';
import { createRequestHandler } from '../api/requests.js';
import { changePilotPublication } from '../lib/pilotMarketplace.js';
import { manageBusinessAccess,digest } from '../lib/businessAdmin.js';
import { PILOT_CONSENT,LEGACY_PILOT_CONSENT,CUSTOMER_CONSENT } from '../lib/quotePolicy.js';
const origin='https://bravo.example.test',rpID='bravo.example.test';
process.env.BRAVO_WEBAUTHN_ORIGIN=origin;process.env.BRAVO_WEBAUTHN_RP_ID=rpID;
const ALUXOR='4d5f8b63-d49f-4a41-9e10-5a66ba211001',BOSQUE='4d5f8b63-d49f-4a41-9e10-5a66ba211002';
const A='a11c0001-2c77-4d3c-8c10-000000000001',B='b05c0001-2c77-4d3c-8c10-000000000001';
const headers={origin,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.88'};
const migration=n=>readFileSync(new URL('../db/migrations/'+n,import.meta.url),'utf8');
const res=()=>({code:0,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(code){this.code=code;return this},json(body){this.body=body;return this}});
const b64=x=>Buffer.from(x).toString('base64url');
const hash=x=>createHash('sha256').update(x).digest();
// Real cryptographic WebAuthn fixture: unique P-256 key, COSE encoding, UV flags and signed assertions.
function authenticator(){
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const jwk=publicKey.export({format:'jwk'}),credential=randomBytes(32),id=b64(credential);
 const cose=encodeCBOR(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,'base64url')],[-3,Buffer.from(jwk.y,'base64url')]]));
 let userHandle,counter=0;
 const data=(type,challenge,o=origin)=>Buffer.from(JSON.stringify({type,challenge,origin:o,crossOrigin:false}));
 return {
  register(options){
   userHandle=options.user.id;
   const len=Buffer.alloc(2);len.writeUInt16BE(credential.length);
   const authData=Buffer.concat([hash(rpID),Buffer.from([0x45]),Buffer.alloc(4),Buffer.alloc(16),len,credential,Buffer.from(cose)]);
   const att=encodeCBOR(new Map([['fmt','none'],['attStmt',new Map()],['authData',authData]]));
   return {id,rawId:id,type:'public-key',response:{clientDataJSON:b64(data('webauthn.create',options.challenge)),attestationObject:b64(att),transports:['internal']},clientExtensionResults:{}};
  },
  login(options,{wrongOrigin=false,noUV=false,handle=userHandle}={}){
   const ct=Buffer.alloc(4);ct.writeUInt32BE(++counter);
   const authData=Buffer.concat([hash(rpID),Buffer.from([noUV?0x01:0x05]),ct]);
   const client=data('webauthn.get',options.challenge,wrongOrigin?'https://wrong.example.test':origin);
   const signature=sign('sha256',Buffer.concat([authData,hash(client)]),privateKey);
   return {id,rawId:id,type:'public-key',response:{clientDataJSON:b64(client),authenticatorData:b64(authData),signature:b64(signature),userHandle:handle},clientExtensionResults:{}};
  }
 };
}
test('Customer Center: signed passkeys, consent-bound ownership and two-sided messages',async t=>{
 const db=new PGlite();
 try{
  for(const n of ['003_bravo_partners.sql','004_bravo_admin_passkeys.sql','005_bravo_pilot_marketplace.sql','006_bravo_business_center.sql','007_bravo_customer_center.sql','007_bravo_customer_center.sql'])await db.exec(migration(n));
  await db.exec(migration('012_bravo_contact_phones.sql'));
  const sql=async(strings,...values)=>(await db.query(strings.reduce((a,s,i)=>a+s+(i<values.length?'$'+(i+1):''),''),values)).rows;
  const handler=createRequestHandler(()=>sql),business=createBusinessHandler(()=>sql);
  const call=async(body,cookie='',extra={},method=body?'POST':'GET')=>{const r=res();await handler({method,query:{customer:'1'},headers:{...headers,cookie,...extra},body},r);return r};
  const biz=async(body,cookie='',method=body?'POST':'GET')=>{const r=res();await business({method,headers:{...headers,cookie},body},r);return r};
  const quote=async(body,cookie='')=>{const r=res();await handler({method:'POST',headers:{...headers,cookie},body},r);return r};
  await changePilotPublication(sql,{partnerId:ALUXOR,publish:true,actor:'test'});await changePilotPublication(sql,{partnerId:BOSQUE,publish:true,actor:'test'});
  const createProvider=async partnerId=>{
   const inv=await manageBusinessAccess(sql,{action:'business_invite',partnerId,label:'Operador prueba',confirmation:'CONFIRMO_ACCESO_PROVEEDOR'},'test'),v=authenticator();
   const opt=await biz({action:'enroll-options',token:inv.token});assert.equal(opt.code,200);
   assert.equal((await biz({action:'enroll-verify',token:inv.token,response:v.register(opt.body.options)})).code,200);
   const login=await biz({action:'login-options'});const signed=await biz({action:'login-verify',response:v.login(login.body.options)});assert.equal(signed.code,200);
   return signed.headers['Set-Cookie'].split(';')[0];
  };
  let a=authenticator(),b=authenticator(),cA,cB,pA,pB,leadA,leadB,guest,original;
  const make=(service,more={})=>({serviceId:service,contactPhone:'8112345678',phoneConsentVersion:QUOTE_PHONE_CONSENT,contactEmail:'same@example.test',goal:'Cotizar proyecto',details:'Prueba aislada',clientRequestId:randomUUID(),consent:true,consentVersion:CUSTOMER_CONSENT,accountQuote:true,...more});
  const createCustomer=async v=>{
   const opts=await call({action:'register-options',accept:true});assert.equal(opts.code,200,JSON.stringify(opts.body));
   const response=v.register(opts.body.options),reg=await call({action:'register-verify',response});assert.equal(reg.code,200,JSON.stringify(reg.body));
   assert.equal((await call({action:'register-verify',response})).code,401);
   const login=await call({action:'login-options'});const signed=v.login(login.body.options),session=await call({action:'login-verify',response:signed});
   assert.equal(session.code,200,JSON.stringify(session.body));assert.ok(session.headers['Set-Cookie'].includes('HttpOnly; Secure; SameSite=Strict; Path=/'));
   assert.equal((await call({action:'login-verify',response:signed})).code,401);
   return session.headers['Set-Cookie'].split(';')[0];
  };
  await t.test('migration creates no accounts and rejects unauthenticated, cross-origin and unaccepted registration',async()=>{
   assert.equal((await sql`SELECT count(*)::int AS n FROM bravo_customers`)[0].n,0);
   assert.equal((await call(undefined)).code,401);
   assert.equal((await call({action:'register-options',accept:true},'',{origin:'https://other.example.test'})).code,403);
   assert.equal((await call({action:'register-options',accept:false})).code,400);
   assert.equal((await quote(make(A))).code,401);
  });
  await t.test('signed customer passkeys create independent cookies, providers cannot authenticate as customer',async()=>{
   cA=await createCustomer(a);cB=await createCustomer(b);assert.notEqual(cA,cB);
   pA=await createProvider(ALUXOR);pB=await createProvider(BOSQUE);
   assert.equal((await call(undefined,pA)).code,401);assert.equal((await biz(undefined,cA)).code,401);
   assert.equal((await call(undefined,cA)).body.dashboard.stats.total,0);
   const opt=await call({action:'login-options'});assert.equal((await call({action:'login-verify',response:a.login(opt.body.options,{wrongOrigin:true})})).code,401);
   const opt2=await call({action:'login-options'});assert.equal((await call({action:'login-verify',response:a.login(opt2.body.options,{noUV:true})})).code,401);
  });
  await t.test('account ownership derives from session, same email and guessed customer identifier cannot claim other quotes',async()=>{
   original=make(A,{customerId:randomUUID(),partnerId:BOSQUE});
   let r=await quote(original,cA);assert.equal(r.code,201,JSON.stringify(r.body));leadA=r.body.requestId;
   const retry=await quote(original,cA);assert.equal(retry.code,200);assert.equal(retry.body.requestId,leadA);
   assert.equal((await quote(original,cB)).code,429);
   r=await quote(make(B,{contactPhone:"8187654321"}),cB);assert.equal(r.code,201,JSON.stringify(r.body));leadB=r.body.requestId;
   r=await quote(make(A,{accountQuote:false,consentVersion:PILOT_CONSENT,contactEmail:'guest@example.test'}),cA);assert.equal(r.code,201);guest=r.body.requestId;
   const ownA=(await call(undefined,cA)).body.dashboard,ownB=(await call(undefined,cB)).body.dashboard;
   assert.deepEqual(ownA.requests.map(x=>x.id),[leadA]);assert.deepEqual(ownB.requests.map(x=>x.id),[leadB]);
   assert.equal(ownA.requests[0].contact_phone,'+528112345678');assert.equal(ownB.requests[0].contact_phone,'+528187654321');
   const providerA=(await biz(undefined,pA)).body.dashboard,providerB=(await biz(undefined,pB)).body.dashboard;
   assert.ok(providerA.requests.every(x=>x.contact_phone==='+528112345678'));
   assert.deepEqual(providerB.requests.map(x=>x.contact_phone),['+528187654321']);
   await sql`UPDATE bravo_requests SET contact_phone=NULL,phone_consent_version=NULL,phone_consented_at=NULL WHERE id=${leadB}`;
   assert.equal((await call(undefined,cB)).body.dashboard.requests[0].contact_phone,null);
   assert.equal((await biz(undefined,pB)).body.dashboard.requests[0].contact_phone,null);
   assert.equal((await quote(make(A,{accountQuote:false}),cA)).code,400);
   assert.equal((await quote(make(A,{consentVersion:PILOT_CONSENT}),cA)).code,400);
   assert.ok(!(await biz(undefined,pA)).body.dashboard.requests.find(x=>x.id===guest).has_chat);
  });
  await t.test('message access is limited to customer and assigned provider, guest and other tenants rejected',async()=>{
   for(const [h,c] of [[call,cB],[biz,pB]])assert.equal((await h({action:'thread',id:leadA},c)).code,404);
   for(const [h,c] of [[call,cA],[biz,pA]])assert.equal((await h({action:'thread',id:guest},c)).code,404);
   const t1=await call({action:'thread',id:leadA},cA);assert.equal(t1.code,200,JSON.stringify(t1.body));assert.deepEqual(t1.body.messages,[]);
   const payload={action:'message-send',id:leadA,message:'¿Cuándo pueden medir?',clientMessageId:randomUUID(),sender_type:'provider'};
   const m=await call(payload,cA);assert.equal(m.code,200,JSON.stringify(m.body));assert.equal(m.body.messages[0].sender_type,'customer');
   const duplicate=await call(payload,cA);assert.equal(duplicate.code,200);assert.equal(duplicate.body.sentId,m.body.sentId);assert.equal(duplicate.body.messages.length,1);
   assert.equal((await biz({action:'message-send',id:leadA,message:'No autorizado',clientMessageId:randomUUID()},pB)).code,404);
   const reply=await biz({action:'message-send',id:leadA,message:'Podemos revisar las medidas.',clientMessageId:randomUUID()},pA);assert.equal(reply.code,200,JSON.stringify(reply.body));
   assert.deepEqual((await call({action:'thread',id:leadA},cA)).body.messages.map(x=>x.sender_type),['customer','provider']);
   assert.equal((await call({action:'thread',id:leadB},cB)).body.messages.length,0);
  });
  await t.test('closing and suspension make conversations read-only while preserving customer history',async()=>{
   assert.equal((await biz({action:'lead-update',id:leadA,status:'Cerrada'},pA)).code,200);
   assert.equal((await call(undefined,cA)).body.dashboard.stats.closed,1);
   const payload={action:'message-send',id:leadA,message:'Otro mensaje',clientMessageId:randomUUID()};
   assert.equal((await call(payload,cA)).code,409);assert.equal((await biz(payload,pA)).code,409);
   assert.equal((await call({action:'thread',id:leadA},cA)).body.messages.length,2);
   await changePilotPublication(sql,{partnerId:BOSQUE,publish:false,actor:'test'});
   assert.equal((await call({action:'thread',id:leadB},cB)).body.writable,false);
   assert.equal((await call({...payload,id:leadB},cB)).code,409);
   assert.equal((await biz({action:'thread',id:leadB},pB)).code,401);
  });
  await t.test('logout clears session, expired or revoked accounts fail closed',async()=>{
   const r=await call({action:'logout'},cA);assert.equal(r.code,200);assert.ok(r.headers['Set-Cookie'].includes('Max-Age=0'));assert.equal((await call(undefined,cA)).code,401);
   const tok=cB.split('=')[1];await sql`UPDATE bravo_customers SET revoked_at=now() WHERE id=(SELECT customer_id FROM bravo_customer_sessions WHERE token_hash=${digest(tok)})`;
   assert.equal((await call(undefined,cB)).code,401);assert.equal((await call({action:'thread',id:leadB},cB)).code,401);
  });
 }finally{await db.close()}
});
