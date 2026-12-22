import { erpBridge,bridgeActions,machineBridge,persistentMachineBridge } from '../lib/erpBridge.js';
import { operationsCenter,operationsActions } from '../lib/operationsCenter.js';
import { projectCenter,projectActions,projectBodyLimit } from '../lib/projectCenter.js';
import { neon } from '@neondatabase/serverless';
import { authActions,handleBusinessAuth,sessionHash,clearCookie,requireBusinessSchema } from '../lib/businessAuth.js';
import { clean,error,validUUID } from '../lib/businessAdmin.js';
import { commercial,commercialActions } from '../lib/commercialEngine.js';
import { conversation } from '../lib/customerMessages.js';
import { requireCustomerSchema } from '../lib/customerAuth.js';
import { QUOTE_PHONE_CONSENT } from '../lib/contactPhone.js';
import { PILOT_CONSENT,CUSTOMER_CONSENT } from '../lib/quotePolicy.js';
async function identity(sql,hash){
 const rows=await sql`SELECT m.id,m.partner_id,m.label,p.display_name,p.description FROM bravo_business_sessions s
 JOIN bravo_business_members m ON m.id=s.member_id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
 WHERE s.token_hash=${hash} AND s.revoked_at IS NULL AND s.expires_at>now() AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL`;
 if(!rows.length)throw error(401,'Sesión de proveedor no válida');return rows[0];
}
async function dashboard(sql,hash){
 // Every projection is derived from the authorized member, never a client-selected tenant.
 const rows=await sql`WITH auth AS (
 SELECT m.id,m.partner_id,m.label,p.display_name,p.description FROM bravo_business_sessions s
 JOIN bravo_business_members m ON m.id=s.member_id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
 WHERE s.token_hash=${hash} AND s.revoked_at IS NULL AND s.expires_at>now() AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL
 ), leads AS (
 SELECT r.id,r.created_at,r.need,r.goal,r.details,r.contact,CASE WHEN r.phone_consent_version=${QUOTE_PHONE_CONSENT} AND r.phone_consented_at IS NOT NULL THEN r.contact_phone END AS contact_phone,r.status,(r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT}) AS has_chat FROM bravo_requests r JOIN auth a ON a.partner_id=r.partner_id
 WHERE r.consent_version IN (${PILOT_CONSENT},${CUSTOMER_CONSENT}) AND r.consented_at IS NOT NULL
 ), services AS (
 SELECT s.id,s.title,s.description,s.category,s.active,s.provider_enabled FROM bravo_partner_services s JOIN auth a ON a.partner_id=s.partner_id ORDER BY s.created_at,s.id LIMIT 100
 )
 SELECT a.label,a.display_name,a.description,a.partner_id,
  (SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC),'[]'::json) FROM (SELECT * FROM leads ORDER BY created_at DESC,id LIMIT 100) x) AS requests,
  (SELECT COALESCE(json_agg(x),'[]'::json) FROM services x) AS services,
  (SELECT json_build_object('total',count(*),'new',count(*) FILTER(WHERE status='Nueva'),'in_progress',count(*) FILTER(WHERE status='En proceso'),'closed',count(*) FILTER(WHERE status='Cerrada')) FROM leads) AS stats
 FROM auth a`;
 if(!rows.length)throw error(401,'Sesión de proveedor no válida');
 return {dashboard:rows[0]};
}
async function mutate(sql,hash,b){
 const user=await identity(sql,hash);
 const member=user.id;
 // Every write uses an active-session guard in the same statement and a tenant-qualified target.
 if(b.action==='lead-update'){
  if(typeof b.id!=='string'||b.id.length>100||!['Nueva','En proceso','Cerrada'].includes(b.status))throw error(400,'Datos inválidos');
  const rows=await sql`WITH auth AS (
   SELECT m.id,m.partner_id FROM bravo_business_members m JOIN bravo_business_sessions s ON s.member_id=m.id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE s.token_hash=${hash} AND m.id=${member}::uuid AND m.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>now() AND p.status='approved' AND pp.published_at IS NOT NULL FOR SHARE OF m,s,p,pp
  ), changed AS (
   UPDATE bravo_requests r SET status=${b.status} FROM auth a WHERE r.partner_id=a.partner_id AND r.id=${b.id} AND r.consent_version IN (${PILOT_CONSENT},${CUSTOMER_CONSENT}) AND r.consented_at IS NOT NULL RETURNING r.id,r.partner_id
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,member_id,event,actor,entity_id) SELECT partner_id,${member}::uuid,'lead_status',${member},id FROM changed
  ) SELECT id FROM changed`;
  if(!rows.length)throw error(404,'Solicitud no disponible');return {notice:'Estado actualizado'};
 }
 if(b.action==='profile-update'){
  const description=clean(b.description,1200,10);if(!description)throw error(400,'La descripción debe tener entre 10 y 1200 caracteres');
  const rows=await sql`WITH auth AS (
   SELECT m.id,m.partner_id FROM bravo_business_members m JOIN bravo_business_sessions s ON s.member_id=m.id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE s.token_hash=${hash} AND m.id=${member}::uuid AND m.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>now() AND p.status='approved' AND pp.published_at IS NOT NULL FOR UPDATE OF p FOR SHARE OF m,s,pp
  ), changed AS (
   UPDATE bravo_partners p SET description=${description},updated_at=now() FROM auth a WHERE p.id=a.partner_id RETURNING p.id
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,member_id,event,actor,entity_id) SELECT id,${member}::uuid,'profile_edit',${member},id::text FROM changed
  ) SELECT id FROM changed`;
  if(!rows.length)throw error(401,'Sesión no disponible');return {notice:'Descripción pública actualizada'};
 }
 if(['service-update','service-create'].includes(b.action)){
  const title=clean(b.title,120,3),description=clean(b.description,1000,5);
  if(!title||!description||typeof b.enabled!=='boolean')throw error(400,'Completa título, descripción y estado');
  if(b.action==='service-update'){
   if(!validUUID(b.id))throw error(400,'Servicio inválido');
   const rows=await sql`WITH auth AS (
    SELECT m.id,m.partner_id FROM bravo_business_members m JOIN bravo_business_sessions s ON s.member_id=m.id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
    WHERE s.token_hash=${hash} AND m.id=${member}::uuid AND m.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>now() AND p.status='approved' AND pp.published_at IS NOT NULL FOR SHARE OF m,s,p,pp
   ), changed AS (
    UPDATE bravo_partner_services s SET title=${title},description=${description},provider_enabled=${b.enabled},active=${b.enabled} FROM auth a WHERE s.partner_id=a.partner_id AND s.id=${b.id}::uuid RETURNING s.id,s.partner_id
   ), audit AS (
    INSERT INTO bravo_business_audit(partner_id,member_id,event,actor,entity_id) SELECT partner_id,${member}::uuid,'service_edit',${member},id::text FROM changed
   ) SELECT id FROM changed`;
   if(!rows.length)throw error(404,'Servicio no disponible');return {notice:'Servicio guardado'};
  }
  const rows=await sql`WITH auth AS (
   SELECT m.id,m.partner_id FROM bravo_business_members m JOIN bravo_business_sessions s ON s.member_id=m.id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
   WHERE s.token_hash=${hash} AND m.id=${member}::uuid AND m.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>now() AND p.status='approved' AND pp.published_at IS NOT NULL FOR UPDATE OF p FOR SHARE OF m,s,pp
  ), changed AS (
   INSERT INTO bravo_partner_services(partner_id,title,description,category,active,provider_enabled) SELECT partner_id,${title},${description},'Construcción',${b.enabled},${b.enabled} FROM auth
   WHERE (SELECT count(*) FROM bravo_partner_services s WHERE s.partner_id=auth.partner_id)<25 RETURNING id,partner_id
  ), audit AS (
   INSERT INTO bravo_business_audit(partner_id,member_id,event,actor,entity_id) SELECT partner_id,${member}::uuid,'service_create',${member},id::text FROM changed
  ) SELECT id FROM changed`;
  if(!rows.length)throw error(409,'Límite de servicios alcanzado o sesión no disponible');return {notice:'Servicio creado'};
 }
 throw error(400,'Acción no válida');
}
export function createBusinessHandler(connect=()=>neon(process.env.DATABASE_URL)){
 return async function handler(req,res){
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return res.status(405).json({ok:false,error:'Método no permitido'})}
  try{
   const b=req.body;
   if(['1','2'].includes(req.query?.bridge)){
    if(req.method!=='POST')throw error(405,'Método no permitido');
    if(req.headers?.origin)throw error(403,'Integración exclusiva de servidor a servidor');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw error(415,'Formato no permitido');
    if(!b||typeof b!=='object'||Array.isArray(b)||Buffer.byteLength(JSON.stringify(b))>16384)throw error(400,'Solicitud inválida');
    if(req.query.bridge==='1'&&process.env.BRAVO_LEGACY_ERP_BRIDGE!=='enabled')throw error(401,'Usa el código únicamente para activar la conexión permanente en Empresas BRavo');
    if(req.query.bridge==='2')return res.status(200).json({ok:true,...await persistentMachineBridge(connect(),{headers:req.headers,body:b})});
    const auth=req.headers?.authorization;const token=typeof auth==='string'&&auth.startsWith('Bearer ')?auth.slice(7):null;
    return res.status(200).json({ok:true,...await machineBridge(connect(),{token,body:b})});
   }
   if(req.method==='POST'){
    if(!process.env.BRAVO_WEBAUTHN_ORIGIN||req.headers?.origin!==process.env.BRAVO_WEBAUTHN_ORIGIN)throw error(403,'Origen no autorizado');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw error(415,'Formato no permitido');
    if(!b||typeof b!=='object'||Array.isArray(b)||Buffer.byteLength(JSON.stringify(b))>projectBodyLimit(b))throw error(400,'Solicitud inválida');
   }
   if(req.method==='GET') {const hash=sessionHash(req),sql=connect();await requireBusinessSchema(sql);return res.status(200).json({ok:true,...await dashboard(sql,hash)})}
   if(b.action==='logout'){
    try{const hash=sessionHash(req),sql=connect();await sql`UPDATE bravo_business_sessions SET revoked_at=now() WHERE token_hash=${hash} AND revoked_at IS NULL`}catch(e){if(e.status!==401)throw e}
    clearCookie(res);return res.status(200).json({ok:true});
   }
   if(authActions.includes(b.action)){const sql=connect();await requireBusinessSchema(sql);return res.status(200).json({ok:true,...await handleBusinessAuth(sql,req,res,b)})}
   const hash=sessionHash(req),sql=connect();await requireBusinessSchema(sql);
   if(bridgeActions.includes(b.action))return res.status(200).json({ok:true,...await erpBridge(sql,{side:'provider',hash,body:b})});
   if(operationsActions.includes(b.action))return res.status(200).json({ok:true,...await operationsCenter(sql,{side:'provider',hash,body:b})});
   if(projectActions.includes(b.action))return res.status(200).json({ok:true,...await projectCenter(sql,{side:'provider',hash,body:b})});
   if(commercialActions.includes(b.action))return res.status(200).json({ok:true,...await commercial(sql,{side:'provider',hash,body:b})});
   if(['thread','message-send'].includes(b.action)){await requireCustomerSchema(sql);return res.status(200).json({ok:true,...await conversation(sql,{side:'provider',hash,body:b})})}
   return res.status(200).json({ok:true,...await mutate(sql,hash,b)});
  }catch(e){const expected=[400,401,403,404,405,409,415,429,503].includes(e.status);if(!expected)console.error('business center request failed');return res.status(expected?e.status:503).json({ok:false,error:expected?e.message:'Business Center no disponible. Intenta nuevamente.'})}
 };
}
export default createBusinessHandler();
