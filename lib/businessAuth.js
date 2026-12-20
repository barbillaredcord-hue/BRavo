import { generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { businessReady,digest,secret,validSecret,error } from './businessAdmin.js';
const COOKIE='__Host-bravo_business_session';
const verifiedContext=()=>{const rpID=process.env.BRAVO_WEBAUTHN_RP_ID,origin=process.env.BRAVO_WEBAUTHN_ORIGIN;if(!rpID||origin!==`https://${rpID}`)throw error(503,'Acceso Business no configurado');return {rpID,origin}};
export const sessionHash=req=>{
 const token=String(req.headers?.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 if(!validSecret(token))throw error(401,'Inicia sesión con tu passkey de proveedor');
 return digest(token);
};
const COOKIE_FLAGS='HttpOnly; Secure; SameSite=Strict; Path=/';
export const clearCookie=res=>res.setHeader('Set-Cookie',COOKIE+'=; '+COOKIE_FLAGS+'; Max-Age=0');
const bytes=id=>Buffer.from(id.replace(/-/g,''),'hex');
const decodeKey=value=>{
 if(value instanceof Uint8Array)return value;
 if(typeof value==='string')return new Uint8Array(Buffer.from(value.replace(/^\\x/,''),'hex'));
 throw error(401,'Credencial inválida');
};
const clientData=(response,type)=>{
 if(!response||typeof response.id!=='string'||response.id.length>2048||typeof response.response?.clientDataJSON!=='string')throw error(400,'Respuesta WebAuthn inválida');
 let data;try{data=JSON.parse(Buffer.from(response.response.clientDataJSON,'base64url').toString('utf8'))}catch{throw error(400,'Respuesta WebAuthn inválida')}
 if(data.type!==type||typeof data.challenge!=='string'||data.challenge.length>256||!data.challenge)throw error(400,'Desafío inválido');
 return data;
};
export async function authBudget(sql,req){
 const ip=req.headers?.['x-vercel-forwarded-for'];
 if(typeof ip!=='string'||!isIP(ip.trim()))throw error(503,'No fue posible validar el origen de la sesión');
 const key=(await sql`SELECT rate_key FROM bravo_quote_config WHERE id=1`)[0]?.rate_key;
 if(!key)throw error(503,'Acceso Business no configurado');
 const scope='biz-auth:'+createHmac('sha256',key).update('biz-auth:'+ip.trim()).digest('hex');
 const rows=await sql`WITH ip_budget AS (
  INSERT INTO bravo_quote_limits(scope_key,bucket_start,used) VALUES(${scope},date_trunc('hour',now()),1)
  ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1 WHERE bravo_quote_limits.used<40 RETURNING used
 ), global_budget AS (
  INSERT INTO bravo_quote_limits(scope_key,bucket_start,used) SELECT 'biz-auth:global',date_trunc('hour',now()),1 FROM ip_budget
  ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1 WHERE bravo_quote_limits.used<300 RETURNING used
 ) SELECT EXISTS(SELECT 1 FROM global_budget) AS allowed`;
 if(!rows[0]?.allowed)throw error(429,'Demasiados intentos. Intenta más tarde.');
}
export const authActions=['enroll-options','enroll-verify','login-options','login-verify'];
export async function handleBusinessAuth(sql,req,res,b){
 const {rpID,origin}=verifiedContext();
 await authBudget(sql,req);
 if(b.action==='enroll-options'){
  if(!validSecret(b.token))throw error(400,'Invitación inválida');
  const rows=await sql`SELECT i.id,i.label,p.display_name FROM bravo_business_invites i JOIN bravo_partners p ON p.id=i.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE i.token_hash=${digest(b.token)} AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now() AND p.status='approved' AND pp.published_at IS NOT NULL`;
  const invite=rows[0];if(!invite)throw error(401,'Invitación inválida, utilizada o vencida');
  const options=await generateRegistrationOptions({rpName:'BRavo Business',rpID,userID:bytes(invite.id),userName:'business-'+invite.id,userDisplayName:invite.display_name+' · '+invite.label,attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'}});
  await sql`INSERT INTO bravo_business_challenges(challenge_hash,purpose,invite_id,expires_at) VALUES(${digest(options.challenge)},'register',${invite.id}::uuid,now()+interval '5 minutes')`;
  return {options};
 }
 if(b.action==='enroll-verify'){
  if(!validSecret(b.token))throw error(400,'Invitación inválida');
  const data=clientData(b.response,'webauthn.create');
  const consumed=await sql`UPDATE bravo_business_challenges c SET consumed_at=now() FROM bravo_business_invites i
   WHERE c.challenge_hash=${digest(data.challenge)} AND c.invite_id=i.id AND c.purpose='register' AND c.consumed_at IS NULL AND c.expires_at>now()
   AND i.token_hash=${digest(b.token)} AND i.revoked_at IS NULL AND i.consumed_at IS NULL AND i.expires_at>now() RETURNING i.id`;
  if(consumed.length!==1)throw error(401,'Invitación o desafío inválido');
  let result;try{result=await verifyRegistrationResponse({response:b.response,expectedChallenge:data.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true})}catch{throw error(401,'Registro de passkey no verificado')}
  const cred=result.registrationInfo?.credential;if(!result.verified||!cred)throw error(401,'Registro de passkey no verificado');
  const transports=Array.isArray(b.response.response?.transports)?b.response.response.transports.filter(x=>['usb','nfc','ble','internal','hybrid','smart-card'].includes(x)).slice(0,8):[];
  // Consume invitation, create membership and audit in the same statement.
  const saved=await sql`WITH eligible AS (
   SELECT i.id FROM bravo_business_invites i JOIN bravo_partners p ON p.id=i.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE i.id=${consumed[0].id}::uuid AND i.token_hash=${digest(b.token)} AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
   AND p.status='approved' AND pp.published_at IS NOT NULL FOR UPDATE OF i,p
  ), used AS (
   UPDATE bravo_business_invites SET consumed_at=now() WHERE id IN(SELECT id FROM eligible) RETURNING id,partner_id,label
  ), member AS (
   INSERT INTO bravo_business_members(id,partner_id,label,credential_id,public_key,counter,transports)
   SELECT id,partner_id,label,${cred.id},decode(${Buffer.from(cred.publicKey).toString('hex')},'hex'),${cred.counter},${JSON.stringify(transports)}::jsonb FROM used RETURNING id,partner_id
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,member_id,event,actor,entity_id) SELECT partner_id,id,'enrolled',id::text,id::text FROM member
  ) SELECT id FROM member`;
  if(saved.length!==1)throw error(401,'Invitación no disponible');
  return {registered:true};
 }
 if(b.action==='login-options'){
  const options=await generateAuthenticationOptions({rpID,userVerification:'required'});
  await sql`INSERT INTO bravo_business_challenges(challenge_hash,purpose,expires_at) VALUES(${digest(options.challenge)},'authenticate',now()+interval '5 minutes')`;
  return {options};
 }
 if(b.action==='login-verify'){
  const data=clientData(b.response,'webauthn.get');
  const consumed=await sql`UPDATE bravo_business_challenges SET consumed_at=now() WHERE challenge_hash=${digest(data.challenge)} AND purpose='authenticate' AND consumed_at IS NULL AND expires_at>now() RETURNING challenge_hash`;
  if(consumed.length!==1)throw error(401,'Desafío vencido o utilizado');
  const rows=await sql`SELECT m.id,m.credential_id,m.public_key,m.counter,m.transports FROM bravo_business_members m JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE m.credential_id=${b.response.id} AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL`;
  const member=rows[0];
  if(!member||b.response.response.userHandle!==bytes(member.id).toString('base64url'))throw error(401,'Passkey de proveedor no autorizada');
  let result;try{result=await verifyAuthenticationResponse({response:b.response,expectedChallenge:data.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:member.credential_id,publicKey:decodeKey(member.public_key),counter:Number(member.counter),transports:member.transports||[]}})}catch{throw error(401,'Passkey de proveedor no verificada')}
  if(!result.verified)throw error(401,'Passkey de proveedor no verificada');
  const token=secret();
  const saved=await sql`WITH eligible AS (
   SELECT m.id FROM bravo_business_members m JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE m.id=${member.id}::uuid AND m.revoked_at IS NULL AND m.counter=${member.counter} AND p.status='approved' AND pp.published_at IS NOT NULL FOR UPDATE OF m,p
  ), updated AS (
   UPDATE bravo_business_members SET counter=${result.authenticationInfo.newCounter},last_used_at=now() WHERE id IN(SELECT id FROM eligible) RETURNING id
  ) INSERT INTO bravo_business_sessions(token_hash,member_id,expires_at) SELECT ${digest(token)},id,now()+interval '8 hours' FROM updated RETURNING member_id`;
  if(saved.length!==1)throw error(401,'Acceso no disponible');
  res.setHeader('Set-Cookie',COOKIE+'='+token+'; '+COOKIE_FLAGS+'; Max-Age=28800');
  return {authenticated:true};
 }
 throw error(400,'Acción no válida');
}
export async function requireBusinessSchema(sql){if(!await businessReady(sql))throw error(503,'Business Center todavía no está habilitado')}
