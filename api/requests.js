import { neon } from '@neondatabase/serverless';
import { createHmac, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { normalizePhone, QUOTE_PHONE_CONSENT } from '../lib/contactPhone.js';
import { pilotSchemaReady } from '../lib/pilotMarketplace.js';
import { PILOT_CONSENT, LEGACY_PILOT_CONSENT, CUSTOMER_CONSENT, uuidPattern } from '../lib/quotePolicy.js';
import { handleCustomerApi } from '../lib/customerApi.js';
import { customerSessionHash,customerIdentity,requireCustomerSchema } from '../lib/customerAuth.js';
const clean=(value,max)=>typeof value==='string'&&value.trim().length<=max?value.trim():null;
const fail=(res,status,error)=>res.status(status).json({ok:false,error});
export function createRequestHandler(connect=()=>neon(process.env.DATABASE_URL)){
 return async function handler(req,res){
 if(req.query?.customer==='1')return handleCustomerApi(req,res,connect);
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return fail(res,405,'Method not allowed');}
 if(!process.env.BRAVO_WEBAUTHN_ORIGIN||req.headers?.origin!==process.env.BRAVO_WEBAUTHN_ORIGIN)return fail(res,403,'Origen no autorizado');
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))return fail(res,415,'Formato no permitido');
 const b=req.body;
 if(!b||typeof b!=='object'||Array.isArray(b))return fail(res,400,'Solicitud inválida');
 if(Number(req.headers?.['content-length']||0)>8192||Buffer.byteLength(JSON.stringify(b))>8192)return fail(res,413,'Solicitud demasiado grande');
 if(b.website_check)return fail(res,400,'Solicitud inválida');
 const serviceId=clean(b.serviceId,36),nonce=clean(b.clientRequestId,36),contact=clean(b.contactEmail,180)?.toLowerCase();
 const goal=clean(b.goal,200),details=clean(b.details??'',1200);
 if(!serviceId||!nonce||!uuidPattern.test(serviceId)||!uuidPattern.test(nonce)||!contact||!/^\S+@\S+\.\S+$/.test(contact)||!goal||goal.length<5||details===null)
  return fail(res,400,'Completa un correo válido y describe lo que necesitas');
 const phone=normalizePhone(b.contactPhone);
 if(!phone)return fail(res,400,'Ingresa un teléfono válido de 10 dígitos (México) o con código de país');
 if(b.phoneConsentVersion!==QUOTE_PHONE_CONSENT)return fail(res,400,'Autoriza compartir tu teléfono para esta cotización. Actualiza la página si es necesario.');
 const account=b.accountQuote===true;
 if(b.consent!==true||(account?b.consentVersion!==CUSTOMER_CONSENT:![PILOT_CONSENT,LEGACY_PILOT_CONSENT].includes(b.consentVersion)))return fail(res,400,'Autoriza el uso de datos para esta cotización');
 try{
  const sql=connect();
  let customerHash=null;
  if(account){customerHash=customerSessionHash(req);await requireCustomerSchema(sql);await customerIdentity(sql,customerHash)}
  if(!await pilotSchemaReady(sql))return fail(res,503,'Las cotizaciones piloto todavía no están habilitadas');
  const ip=typeof req.headers?.['x-vercel-forwarded-for']==='string'?req.headers['x-vercel-forwarded-for'].trim():'';
  if(!isIP(ip))return fail(res,503,'No se pudo validar el origen de la solicitud');
  const config=await sql`SELECT rate_key FROM bravo_quote_config WHERE id=1`;
  if(!config[0]?.rate_key)return fail(res,503,'Las cotizaciones piloto todavía no están habilitadas');
  const hash=(scope,value)=>scope+':'+createHmac('sha256',config[0].rate_key).update(scope+':'+value).digest('hex');
  const contactKey=hash('email',contact),ipKey=hash('ip',ip);
  const id='BR-'+randomUUID();
  // Eligibility, rate limits and request creation are one atomic statement. Only
  // server-owned listing fields are persisted; no client-supplied business/status.
  const rows=await sql`WITH customer_auth AS (
   SELECT c.id FROM bravo_customer_sessions cs JOIN bravo_customers c ON c.id=cs.customer_id
   WHERE ${account}::boolean AND cs.token_hash=${customerHash} AND cs.revoked_at IS NULL AND cs.expires_at>now() AND c.revoked_at IS NULL
   FOR SHARE OF cs,c
  ), eligible AS (
   SELECT p.id AS partner_id,p.display_name AS business,s.id AS service_id,s.category,s.title
   FROM bravo_pilot_profiles pp JOIN bravo_partners p ON p.id=pp.partner_id
   JOIN bravo_partner_services s ON s.partner_id=p.id
   WHERE s.id=${serviceId}::uuid AND s.active=true AND p.status='approved'
    AND pp.published_at IS NOT NULL AND pp.quotes_enabled=true AND (NOT ${account}::boolean OR EXISTS(SELECT 1 FROM customer_auth)) FOR SHARE OF pp,p,s
  ), existing AS (
   SELECT r.id FROM bravo_requests r JOIN eligible e ON e.service_id=r.service_id
   WHERE r.client_request_id=${nonce}::uuid AND r.contact=${contact}
    AND r.contact_phone=${phone} AND r.phone_consent_version=${QUOTE_PHONE_CONSENT} AND r.phone_consented_at IS NOT NULL AND r.goal=${goal} AND r.details=${details} AND r.consent_version=${b.consentVersion} AND r.customer_id IS NOT DISTINCT FROM (SELECT id FROM customer_auth)
  ), ip_budget AS (
   INSERT INTO bravo_quote_limits(scope_key,bucket_start,used)
   SELECT ${ipKey},date_trunc('hour',now()),1 FROM eligible WHERE NOT EXISTS(SELECT 1 FROM bravo_requests WHERE client_request_id=${nonce}::uuid)
   ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1
    WHERE bravo_quote_limits.used<10 RETURNING used
  ), contact_budget AS (
   INSERT INTO bravo_quote_limits(scope_key,bucket_start,used)
   SELECT ${contactKey},date_trunc('day',now(),'UTC'),1 FROM ip_budget
   ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1
    WHERE bravo_quote_limits.used<3 RETURNING used
  ), global_budget AS (
   INSERT INTO bravo_quote_limits(scope_key,bucket_start,used)
   SELECT 'global',date_trunc('hour',now()),1 FROM contact_budget
   ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1
    WHERE bravo_quote_limits.used<30 RETURNING used
  ), created AS (
   INSERT INTO bravo_requests(id,business,category,need,goal,details,contact,status,partner_id,service_id,client_request_id,consent_version,consented_at,customer_id,contact_phone,phone_consent_version,phone_consented_at)
   SELECT ${id},e.business,e.category,e.title,${goal},${details},${contact},'Nueva',e.partner_id,e.service_id,${nonce}::uuid,${b.consentVersion},now(),(SELECT id FROM customer_auth),${phone},${QUOTE_PHONE_CONSENT},now()
   FROM eligible e CROSS JOIN global_budget
   ON CONFLICT(client_request_id) DO NOTHING RETURNING id
  ) SELECT COALESCE((SELECT id FROM created),(SELECT id FROM existing)) AS id,
   EXISTS(SELECT 1 FROM eligible) AS eligible,EXISTS(SELECT 1 FROM created) AS created`;
  const result=rows[0];
  if(!result?.eligible)return fail(res,403,'Este servicio no recibe cotizaciones');
  if(!result.id)return fail(res,429,'Límite de solicitudes alcanzado. Intenta más tarde.');
  return res.status(result.created?201:200).json({ok:true,requestId:result.id,message:'Solicitud recibida en BRavo para revisión'});
 }catch(error){if(error.status===401)return fail(res,401,'Inicia sesión como cliente');if(error.status===503)return fail(res,503,'Servicio temporalmente no disponible');console.error('pilot quote failed');return fail(res,503,'No se pudo guardar la solicitud. Intenta nuevamente.');}
 };
}
export default createRequestHandler();
