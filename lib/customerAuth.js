import { generateRegistrationOptions,generateAuthenticationOptions,verifyRegistrationResponse,verifyAuthenticationResponse } from '@simplewebauthn/server';
import { createHmac,randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { digest,secret,validSecret,error } from './businessAdmin.js';
const COOKIE='__Host-bravo_customer_session',flags='HttpOnly; Secure; SameSite=Strict; Path=/';
const bytes=id=>Buffer.from(id.replace(/-/g,''),'hex');
export function customerSessionHash(req){
 const token=String(req.headers?.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 if(!validSecret(token))throw error(401,'Inicia sesión como cliente');
 return digest(token);
}
export async function requireCustomerSchema(sql){
 const r=await sql`SELECT to_regclass('public.bravo_customers') AS accounts,to_regclass('public.bravo_customer_challenges') AS challenges,to_regclass('public.bravo_customer_sessions') AS sessions,to_regclass('public.bravo_request_messages') AS messages,EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='bravo_requests' AND column_name='customer_id') AS linked`;
 if(!r[0]?.accounts||!r[0]?.challenges||!r[0]?.sessions||!r[0]?.messages||!r[0]?.linked)throw error(503,'Customer Center todavía no está habilitado');
}
export async function customerIdentity(sql,hash){
 const rows=await sql`SELECT c.id FROM bravo_customer_sessions s JOIN bravo_customers c ON c.id=s.customer_id WHERE s.token_hash=${hash} AND s.revoked_at IS NULL AND s.expires_at>now() AND c.revoked_at IS NULL`;
 if(!rows.length)throw error(401,'Sesión de cliente no válida');
 return rows[0].id;
}
export async function customerLogout(sql,req,res){
 try{const hash=customerSessionHash(req);await sql`UPDATE bravo_customer_sessions SET revoked_at=now() WHERE token_hash=${hash} AND revoked_at IS NULL`}catch(e){if(e.status!==401)throw e}
 res.setHeader('Set-Cookie',COOKIE+'=; '+flags+'; Max-Age=0');
}
async function budget(sql,req){
 const ip=req.headers?.['x-vercel-forwarded-for'];if(typeof ip!=='string'||!isIP(ip.trim()))throw error(503,'No se pudo validar el origen');
 const key=(await sql`SELECT rate_key FROM bravo_quote_config WHERE id=1`)[0]?.rate_key;if(!key)throw error(503,'Customer Center no configurado');
 const scope='cust-auth:'+createHmac('sha256',key).update('cust-auth:'+ip.trim()).digest('hex');
 const rows=await sql`WITH ip_budget AS (
 INSERT INTO bravo_quote_limits(scope_key,bucket_start,used) VALUES(${scope},date_trunc('hour',now()),1)
 ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1 WHERE bravo_quote_limits.used<30 RETURNING used
 ), global_budget AS (
 INSERT INTO bravo_quote_limits(scope_key,bucket_start,used) SELECT 'cust-auth:global',date_trunc('hour',now()),1 FROM ip_budget
 ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1 WHERE bravo_quote_limits.used<300 RETURNING used
 ) SELECT EXISTS(SELECT 1 FROM global_budget) AS allowed`;
 if(!rows[0]?.allowed)throw error(429,'Demasiados intentos. Intenta más tarde.');
}
function clientData(response,type){
 if(!response||typeof response.id!=='string'||response.id.length>2048||typeof response.response?.clientDataJSON!=='string')throw error(400,'Respuesta WebAuthn inválida');
 let d;try{d=JSON.parse(Buffer.from(response.response.clientDataJSON,'base64url').toString('utf8'))}catch{throw error(400,'Desafío inválido')}
 if(d.type!==type||typeof d.challenge!=='string'||!d.challenge||d.challenge.length>256)throw error(400,'Desafío inválido');
 return d;
}
const keyBytes=v=>v instanceof Uint8Array?v:typeof v==='string'?new Uint8Array(Buffer.from(v.replace(/^\\x/,''),'hex')):null;
export const customerAuthActions=['register-options','register-verify','login-options','login-verify'];
export async function customerAuth(sql,req,res,b){
 const rpID=process.env.BRAVO_WEBAUTHN_RP_ID,origin=process.env.BRAVO_WEBAUTHN_ORIGIN;
 if(!rpID||origin!==`https://${rpID}`)throw error(503,'Passkeys no configuradas');
 await budget(sql,req);
 if(b.action==='register-options'){
  if(b.accept!==true)throw error(400,'Confirma que crearás una cuenta mediante passkey');
  const id=randomUUID(),options=await generateRegistrationOptions({rpName:'BRavo Clientes',rpID,userID:bytes(id),userName:'cliente-'+id,userDisplayName:'Cliente BRavo',attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'}});
  await sql`INSERT INTO bravo_customer_challenges(challenge_hash,purpose,customer_id,expires_at) VALUES(${digest(options.challenge)},'register',${id}::uuid,now()+interval '5 minutes')`;
  return {options};
 }
 if(b.action==='login-options'){
  const options=await generateAuthenticationOptions({rpID,userVerification:'required'});
  await sql`INSERT INTO bravo_customer_challenges(challenge_hash,purpose,expires_at) VALUES(${digest(options.challenge)},'authenticate',now()+interval '5 minutes')`;
  return {options};
 }
 const register=b.action==='register-verify',d=clientData(b.response,register?'webauthn.create':'webauthn.get');
 const used=await sql`UPDATE bravo_customer_challenges SET consumed_at=now() WHERE challenge_hash=${digest(d.challenge)} AND purpose=${register?'register':'authenticate'} AND consumed_at IS NULL AND expires_at>now() RETURNING customer_id`;
 if(used.length!==1)throw error(401,'Desafío vencido o utilizado');
 if(register){
  let r;try{r=await verifyRegistrationResponse({response:b.response,expectedChallenge:d.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true})}catch{throw error(401,'Registro no verificado')}
  const c=r.registrationInfo?.credential;if(!r.verified||!c)throw error(401,'Registro no verificado');
  const transports=Array.isArray(b.response.response?.transports)?b.response.response.transports.filter(x=>['usb','nfc','ble','internal','hybrid','smart-card'].includes(x)).slice(0,8):[];
  const saved=await sql`INSERT INTO bravo_customers(id,credential_id,public_key,counter,transports)
   SELECT ${used[0].customer_id}::uuid,${c.id},decode(${Buffer.from(c.publicKey).toString('hex')},'hex'),${c.counter},${JSON.stringify(transports)}::jsonb
   WHERE NOT EXISTS(SELECT 1 FROM bravo_business_members WHERE credential_id=${c.id}) AND NOT EXISTS(SELECT 1 FROM bravo_admin_passkeys WHERE credential_id=${c.id})
   ON CONFLICT DO NOTHING RETURNING id`;
  if(saved.length!==1)throw error(409,'Passkey ya registrada, utiliza el acceso correspondiente');
  return {registered:true};
 }
 const row=(await sql`SELECT id,credential_id,public_key,counter,transports FROM bravo_customers WHERE credential_id=${b.response.id} AND revoked_at IS NULL`)[0];
 if(!row||b.response.response.userHandle!==bytes(row.id).toString('base64url'))throw error(401,'Passkey de cliente no autorizada');
 let verified;try{verified=await verifyAuthenticationResponse({response:b.response,expectedChallenge:d.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:row.credential_id,publicKey:keyBytes(row.public_key),counter:Number(row.counter),transports:row.transports||[]}})}catch{throw error(401,'Passkey no verificada')}
 if(!verified.verified)throw error(401,'Passkey no verificada');
 const token=secret();
 const saved=await sql`WITH updated AS (UPDATE bravo_customers SET counter=${verified.authenticationInfo.newCounter},last_used_at=now() WHERE id=${row.id}::uuid AND counter=${row.counter} AND revoked_at IS NULL RETURNING id)
 INSERT INTO bravo_customer_sessions(token_hash,customer_id,expires_at) SELECT ${digest(token)},id,now()+interval '8 hours' FROM updated RETURNING customer_id`;
 if(saved.length!==1)throw error(401,'Sesión no disponible');
 res.setHeader('Set-Cookie',COOKIE+'='+token+'; '+flags+'; Max-Age=28800');
 return {authenticated:true};
}
