import { erpBridge,bridgeActions } from './erpBridge.js';
import { operationsCenter,operationsActions } from './operationsCenter.js';
import { projectCenter,projectActions } from './projectCenter.js';
import { customerSessionHash,customerIdentity,customerAuth,customerAuthActions,customerLogout,requireCustomerSchema } from './customerAuth.js';
import { commercial,commercialActions } from './commercialEngine.js';
import { conversation } from './customerMessages.js';
import { QUOTE_PHONE_CONSENT } from './contactPhone.js';
import { CUSTOMER_CONSENT } from './quotePolicy.js';
import { error } from './businessAdmin.js';
async function dashboard(sql,hash){
 const rows=await sql`WITH auth AS (
 SELECT c.id FROM bravo_customer_sessions s JOIN bravo_customers c ON c.id=s.customer_id WHERE s.token_hash=${hash} AND s.revoked_at IS NULL AND s.expires_at>now() AND c.revoked_at IS NULL
 ), owned AS (
 SELECT r.id,r.created_at,r.business,r.need,r.goal,r.details,CASE WHEN r.phone_consent_version=${QUOTE_PHONE_CONSENT} AND r.phone_consented_at IS NOT NULL THEN r.contact_phone END AS contact_phone,r.status,
 (r.status<>'Cerrada' AND p.status='approved' AND pp.published_at IS NOT NULL) AS chat_enabled
 FROM bravo_requests r JOIN auth a ON a.id=r.customer_id JOIN bravo_partners p ON p.id=r.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
 WHERE r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL
 )
 SELECT (SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC),'[]'::json) FROM (SELECT * FROM owned ORDER BY created_at DESC,id LIMIT 100) x) AS requests,
 (SELECT json_build_object('total',count(*),'new',count(*) FILTER(WHERE status='Nueva'),'in_progress',count(*) FILTER(WHERE status='En proceso'),'closed',count(*) FILTER(WHERE status='Cerrada')) FROM owned) AS stats
 FROM auth`;
 if(!rows.length)throw error(401,'Sesión de cliente no válida');return {dashboard:rows[0]};
}
export async function handleCustomerApi(req,res,connect){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return res.status(405).json({ok:false,error:'Método no permitido'})}
  const b=req.body;
  if(req.method==='POST'){
   if(!process.env.BRAVO_WEBAUTHN_ORIGIN||req.headers?.origin!==process.env.BRAVO_WEBAUTHN_ORIGIN)throw error(403,'Origen no autorizado');
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw error(415,'Formato no permitido');
   if(!b||typeof b!=='object'||Array.isArray(b)||Buffer.byteLength(JSON.stringify(b))>32768)throw error(400,'Solicitud inválida');
  }
  if(req.method==='GET'){
   const hash=customerSessionHash(req),sql=connect();await requireCustomerSchema(sql);
   if(req.query?.session==='1'){await customerIdentity(sql,hash);return res.status(200).json({ok:true,authenticated:true})}
   return res.status(200).json({ok:true,...await dashboard(sql,hash)});
  }
  if(customerAuthActions.includes(b.action)){
   const sql=connect();await requireCustomerSchema(sql);return res.status(200).json({ok:true,...await customerAuth(sql,req,res,b)});
  }
  if(b.action==='logout'){
   await customerLogout(connect(),req,res);return res.status(200).json({ok:true});
  }
  const hash=customerSessionHash(req),sql=connect();await requireCustomerSchema(sql);
  if(bridgeActions.includes(b.action))return res.status(200).json({ok:true,...await erpBridge(sql,{side:'customer',hash,body:b})});
  if(operationsActions.includes(b.action))return res.status(200).json({ok:true,...await operationsCenter(sql,{side:'customer',hash,body:b})});
   if(projectActions.includes(b.action))return res.status(200).json({ok:true,...await projectCenter(sql,{side:'customer',hash,body:b})});
   if(commercialActions.includes(b.action))return res.status(200).json({ok:true,...await commercial(sql,{side:'customer',hash,body:b})});
  if(['thread','message-send'].includes(b.action))return res.status(200).json({ok:true,...await conversation(sql,{side:'customer',hash,body:b})});
  throw error(400,'Acción inválida');
 }catch(e){const expected=[400,401,403,404,409,415,429,503].includes(e.status);if(!expected)console.error('customer center request failed');return res.status(expected?e.status:503).json({ok:false,error:expected?e.message:'Customer Center no disponible'})}
}
