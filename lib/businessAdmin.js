import { createHash, randomBytes } from 'node:crypto';
import { uuidPattern } from './quotePolicy.js';
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const secret=()=>randomBytes(32).toString('base64url');
export const validSecret=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
export const clean=(v,n,min=0)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=n?v.trim():null;
export const validUUID=v=>typeof v==='string'&&uuidPattern.test(v);
export const error=(status,message)=>Object.assign(new Error(message),{status});
export async function businessReady(sql){
 const rows=await sql`SELECT to_regclass('public.bravo_business_invites') AS invites,to_regclass('public.bravo_business_members') AS members,to_regclass('public.bravo_business_challenges') AS challenges,to_regclass('public.bravo_business_sessions') AS sessions,to_regclass('public.bravo_business_audit') AS audit`;
 return Boolean(rows[0]?.invites&&rows[0]?.members&&rows[0]?.challenges&&rows[0]?.sessions&&rows[0]?.audit);
}
export async function listBusinessAccess(sql){
 const members=await sql`SELECT id,partner_id,label,created_at,last_used_at,revoked_at FROM bravo_business_members ORDER BY created_at DESC LIMIT 100`;
 const invites=await sql`SELECT id,partner_id,label,created_at,expires_at FROM bravo_business_invites WHERE consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 100`;
 return {members,invites};
}
// Only called after a recent administrator passkey session has been verified.
export async function manageBusinessAccess(sql,b,actor){
 if(!await businessReady(sql))throw error(409,'Falta aplicar migración 006');
 if(b.confirmation!=='CONFIRMO_ACCESO_PROVEEDOR'||!validUUID(b.partnerId))throw error(400,'Confirma el proveedor y la operación');
 if(b.action==='business_invite'){
  const label=clean(b.label,80,2);if(!label)throw error(400,'Indica el nombre de la persona autorizada');
  const token=secret();
  const rows=await sql`WITH eligible AS (
   SELECT p.id FROM bravo_partners p JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE p.id=${b.partnerId}::uuid AND p.status='approved' AND pp.published_at IS NOT NULL
   FOR UPDATE OF p
  ), created AS (
   INSERT INTO bravo_business_invites(partner_id,label,token_hash,created_by,expires_at)
   SELECT id,${label},${digest(token)},${actor},now()+interval '30 minutes' FROM eligible
   WHERE (SELECT count(*) FROM bravo_business_members WHERE partner_id=eligible.id AND revoked_at IS NULL)
    +(SELECT count(*) FROM bravo_business_invites WHERE partner_id=eligible.id AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>now())<10
   RETURNING id,partner_id,label,expires_at
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,event,actor,entity_id) SELECT partner_id,'invite_created',${actor},id::text FROM created
  ) SELECT id,label,expires_at FROM created`;
  if(!rows.length)throw error(409,'El perfil debe estar activo y no superar diez accesos o invitaciones vigentes');
  return {invite:rows[0],token};
 }
 if(!validUUID(b.id))throw error(400,'Identificador inválido');
 if(b.action==='business_revoke'){
  const rows=await sql`WITH revoked AS (
   UPDATE bravo_business_members SET revoked_at=now() WHERE id=${b.id}::uuid AND partner_id=${b.partnerId}::uuid AND revoked_at IS NULL RETURNING id,partner_id
  ), sessions AS (
   UPDATE bravo_business_sessions SET revoked_at=now() WHERE member_id IN(SELECT id FROM revoked) AND revoked_at IS NULL
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,member_id,event,actor,entity_id) SELECT partner_id,id,'member_revoked',${actor},id::text FROM revoked
  ) SELECT id FROM revoked`;
  if(!rows.length)throw error(404,'Acceso no encontrado o ya revocado');
  return {notice:'Acceso y sesiones revocados'};
 }
 if(b.action==='business_cancel_invite'){
  const rows=await sql`WITH revoked AS (
   UPDATE bravo_business_invites SET revoked_at=now() WHERE id=${b.id}::uuid AND partner_id=${b.partnerId}::uuid AND revoked_at IS NULL AND consumed_at IS NULL RETURNING id,partner_id
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,event,actor,entity_id) SELECT partner_id,'invite_revoked',${actor},id::text FROM revoked
  ) SELECT id FROM revoked`;
  if(!rows.length)throw error(404,'Invitación no encontrada o ya utilizada');
  return {notice:'Invitación cancelada'};
 }
 throw error(400,'Acción inválida');
}
