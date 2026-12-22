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
import { manageBusinessAccess,listBusinessAccess,digest } from '../lib/businessAdmin.js';
import { PILOT_CONSENT,LEGACY_PILOT_CONSENT } from '../lib/quotePolicy.js';
const origin='https://bravo.example.test',rpID='bravo.example.test';
process.env.BRAVO_WEBAUTHN_ORIGIN=origin;process.env.BRAVO_WEBAUTHN_RP_ID=rpID;
const ALUXOR='4d5f8b63-d49f-4a41-9e10-5a66ba211001',BOSQUE='4d5f8b63-d49f-4a41-9e10-5a66ba211002';
const A='a11c0001-2c77-4d3c-8c10-000000000001',B='b05c0001-2c77-4d3c-8c10-000000000001';
const headers={origin,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.81'};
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
test('Business Center: real PostgreSQL and signed WebAuthn, independent provider sessions',async t=>{
 const db=new PGlite();
 try{
  for(const name of ['003_bravo_partners.sql','004_bravo_admin_passkeys.sql','005_bravo_pilot_marketplace.sql','006_bravo_business_center.sql','006_bravo_business_center.sql','007_bravo_customer_center.sql'])await db.exec(migration(name));
  await db.exec(migration('012_bravo_contact_phones.sql'));
  const sql=async(strings,...values)=>(await db.query(strings.reduce((a,s,i)=>a+s+(i<values.length?'$'+(i+1):''),''),values)).rows;
  const portal=createBusinessHandler(()=>sql),quote=createRequestHandler(()=>sql);
  const call=async(body,cookie='',extra={},method='POST')=>{const r=res();await portal({method,headers:{...headers,cookie,...extra},body},r);return r};
  const get=cookie=>call(undefined,cookie,{},'GET');
  const admin=(action,partnerId,extra={})=>manageBusinessAccess(sql,{action,partnerId,confirmation:'CONFIRMO_ACCESO_PROVEEDOR',...extra},'admin@example.test');
  await changePilotPublication(sql,{partnerId:ALUXOR,publish:true,actor:'test'});
  await changePilotPublication(sql,{partnerId:BOSQUE,publish:true,actor:'test'});
  let inviteA,inviteB,a=authenticator(),b=authenticator(),cookieA,cookieB,leadA,leadB,legacy,memberA;
  const makeQuote=async(service,consentVersion,email)=>{const r=res();await quote({method:'POST',headers,body:{serviceId:service,clientRequestId:randomUUID(),contactPhone:'8112345678',phoneConsentVersion:QUOTE_PHONE_CONSENT,contactEmail:email,goal:'Cotizar proyecto',details:'Datos sintéticos de prueba',consent:true,consentVersion}},r);assert.equal(r.code,201,JSON.stringify(r.body));return r.body.requestId};
  const register=async(inv,auth)=>{
   const opts=await call({action:'enroll-options',token:inv.token});assert.equal(opts.code,200,JSON.stringify(opts.body));
   const response=auth.register(opts.body.options);
   const reg=await call({action:'enroll-verify',token:inv.token,response});assert.equal(reg.code,200,JSON.stringify(reg.body));
   assert.equal((await call({action:'enroll-verify',token:inv.token,response})).code,401);
   assert.equal((await call({action:'enroll-options',token:inv.token})).code,401);
  };
  const login=async auth=>{
   const opts=await call({action:'login-options'});assert.equal(opts.code,200,JSON.stringify(opts.body));
   const response=auth.login(opts.body.options),r=await call({action:'login-verify',response});
   assert.equal(r.code,200,JSON.stringify(r.body));assert.ok(r.headers['Set-Cookie'].includes('HttpOnly; Secure; SameSite=Strict; Path=/'));
   assert.equal((await call({action:'login-verify',response})).code,401);
   return r.headers['Set-Cookie'].split(';')[0];
  };
  await t.test('fail closed: no business credentials or invites seeded, admin cookie does not grant access, foreign origin rejected',async()=>{
   assert.deepEqual(await listBusinessAccess(sql),{members:[],invites:[]});
   assert.equal((await get('bravo_admin_session='+b64(randomBytes(32)))).code,401);
   assert.equal((await call({action:'login-options'},'',{origin:'https://wrong.example.test'})).code,403);
   assert.equal((await call({action:'enroll-options',token:b64(randomBytes(32))})).code,401);
  });
  await t.test('admin-only invitation scoped to pilot, hashed token, cancellation and expiry',async()=>{
   inviteA=await admin('business_invite',ALUXOR,{label:'Operador A'});
   inviteB=await admin('business_invite',BOSQUE,{label:'Operador B'});
   const cancelled=await admin('business_invite',ALUXOR,{label:'Cancelar'});
   await admin('business_cancel_invite',ALUXOR,{id:cancelled.invite.id});
   assert.equal((await call({action:'enroll-options',token:cancelled.token})).code,401);
   const expired=await admin('business_invite',ALUXOR,{label:'Vencida'});
   await sql`UPDATE bravo_business_invites SET expires_at=now()-interval '1 second' WHERE id=${expired.invite.id}::uuid`;
   assert.equal((await call({action:'enroll-options',token:expired.token})).code,401);
   const rows=await sql`SELECT token_hash FROM bravo_business_invites WHERE id=${inviteA.invite.id}::uuid`;assert.equal(rows[0].token_hash,digest(inviteA.token));
   assert.ok(!JSON.stringify(await listBusinessAccess(sql)).includes(inviteA.token));
   await assert.rejects(admin('business_invite',randomUUID(),{label:'Otro'}),{status:409});
  });
  await t.test('real passkey enrollment, replay rejection, independent cookie and signed login',async()=>{
   await register(inviteA,a);await register(inviteB,b);cookieA=await login(a);cookieB=await login(b);
   assert.notEqual(cookieA,cookieB);assert.equal((await get(cookieA)).body.dashboard.display_name,'ALUXOR');assert.equal((await get(cookieB)).body.dashboard.display_name,'BosqueReal');
   memberA=(await listBusinessAccess(sql)).members.find(m=>m.partner_id===ALUXOR).id;
  });
  await t.test('WebAuthn rejects wrong origin, missing verification and wrong user handle',async()=>{
   for(const opts of [{wrongOrigin:true},{noUV:true},{handle:b64(randomBytes(16))}]){
    const op=await call({action:'login-options'});const r=await call({action:'login-verify',response:a.login(op.body.options,opts)});assert.equal(r.code,401);
   }
  });
  await t.test('customer consent isolation: direct sharing only for own v2 requests, legacy and other tenant hidden',async()=>{
   leadA=await makeQuote(A,PILOT_CONSENT,'a@example.test');leadB=await makeQuote(B,PILOT_CONSENT,'b@example.test');legacy=await makeQuote(A,LEGACY_PILOT_CONSENT,'old@example.test');
   const da=(await get(cookieA)).body.dashboard,dbb=(await get(cookieB)).body.dashboard;
   assert.deepEqual(da.requests.map(r=>r.id),[leadA]);assert.deepEqual(dbb.requests.map(r=>r.id),[leadB]);assert.equal(da.stats.total,1);assert.equal(dbb.stats.total,1);
   for(const id of [leadB,legacy])assert.equal((await call({action:'lead-update',id,status:'Cerrada',partnerId:BOSQUE},cookieA)).code,404);
   assert.equal((await call({action:'lead-update',id:leadA,status:'En proceso',partnerId:BOSQUE},cookieA)).code,200);
   assert.equal((await get(cookieA)).body.dashboard.stats.in_progress,1);
   assert.equal((await get(cookieB)).body.dashboard.requests[0].status,'Nueva');
  });
  await t.test('profile and service writes cannot cross tenants; pause survives admin suspension and republish',async()=>{
   assert.equal((await call({action:'service-update',id:B,title:'Intrusión',description:'No debe guardarse',enabled:true},cookieA)).code,404);
   assert.equal((await call({action:'profile-update',partnerId:BOSQUE,description:'Descripción propia actualizada.'},cookieA)).code,200);
   assert.notEqual((await get(cookieB)).body.dashboard.description,'Descripción propia actualizada.');
   const update=await call({action:'service-update',id:A,title:'Canceles actualizados',description:'Trabajos personalizados',enabled:false},cookieA);assert.equal(update.code,200,JSON.stringify(update.body));
   const newService=await call({action:'service-create',partnerId:BOSQUE,title:'Servicio nuevo',description:'Servicio de prueba',enabled:true},cookieA);assert.equal(newService.code,200,JSON.stringify(newService.body));
   assert.equal((await get(cookieA)).body.dashboard.services.length,4);assert.equal((await get(cookieB)).body.dashboard.services.length,3);
   await changePilotPublication(sql,{partnerId:ALUXOR,publish:false,actor:'test'});assert.equal((await get(cookieA)).code,401);
   await changePilotPublication(sql,{partnerId:ALUXOR,publish:true,actor:'test'});
   assert.equal((await get(cookieA)).body.dashboard.services.find(s=>s.id===A).active,false);
  });
  await t.test('revocation invalidates sessions and credentials, logout clears own session; audit saved',async()=>{
   await admin('business_revoke',ALUXOR,{id:memberA});assert.equal((await get(cookieA)).code,401);
   assert.equal((await call({action:'profile-update',description:'No autorizado'},cookieA)).code,401);
   const options=await call({action:'login-options'});assert.equal((await call({action:'login-verify',response:a.login(options.body.options)})).code,401);
   const out=await call({action:'logout'},cookieB);assert.equal(out.code,200);assert.ok(out.headers['Set-Cookie'].includes('Max-Age=0'));assert.equal((await get(cookieB)).code,401);
   const events=(await sql`SELECT DISTINCT event FROM bravo_business_audit`).map(r=>r.event);
   for(const event of ['invite_created','invite_revoked','enrolled','lead_status','profile_edit','service_edit','service_create','member_revoked'])assert.ok(events.includes(event),event);
  });
 }finally{await db.close()}
});
