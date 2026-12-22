import { neon } from '@neondatabase/serverless';
import { normalizePhone, PARTNER_PHONE_CONSENT } from '../../lib/contactPhone.js';
const clean=(x,max)=>typeof x==='string'&&x.trim().length<=max?x.trim():'';
export function createPartnerApplicationHandler(connect=()=>neon(process.env.DATABASE_URL)){
 return async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({ok:false,error:'Method not allowed'});}
 if(!process.env.BRAVO_WEBAUTHN_ORIGIN||req.headers?.origin!==process.env.BRAVO_WEBAUTHN_ORIGIN)return res.status(403).json({ok:false,error:'Origen no autorizado'});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))return res.status(415).json({ok:false,error:'Formato no permitido'});
 const body=req.body;
 if(!body||typeof body!=='object'||Array.isArray(body))return res.status(400).json({ok:false,error:'Solicitud inválida'});
 if(Number(req.headers?.['content-length']||0)>8192||Buffer.byteLength(JSON.stringify(body))>8192)return res.status(413).json({ok:false,error:'Solicitud demasiado grande.'});
 if(body.website_check)return res.status(200).json({ok:true,message:'Solicitud recibida'});
 const name=clean(body.businessName,120),contact=clean(body.contactEmail,180),service=clean(body.service,500),website=clean(body.website,300);
 const phone=normalizePhone(body.contactPhone);
 if((body.privacyAccepted!==true&&body.privacyAccepted!=='on')||body.phoneConsentVersion!==PARTNER_PHONE_CONSENT)return res.status(400).json({ok:false,error:'Confirma que autorizas el uso de tus datos y teléfono para revisar la solicitud.'});
 if(!phone)return res.status(400).json({ok:false,error:'Ingresa un teléfono válido de 10 dígitos (México) o con código de país'});
 if(name.length<3||service.length<10||!/^\S+@\S+\.\S+$/.test(contact))return res.status(400).json({ok:false,error:'Completa el nombre, correo y descripción del servicio.'});
 if(body.website&&!website)return res.status(400).json({ok:false,error:'URL no válida'});
 if(website){try{const u=new URL(website);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return res.status(400).json({ok:false,error:'URL no válida'});}catch{return res.status(400).json({ok:false,error:'URL no válida'});}}
 try{
  const sql=connect();
  const saved=await sql`INSERT INTO bravo_partner_applications(business_name,contact_email,service_description,website_url,contact_phone,phone_consent_version,phone_consented_at)
  SELECT ${name},${contact.toLowerCase()},${service},${website||null},${phone},${PARTNER_PHONE_CONSENT},now()
  WHERE (SELECT count(*) FROM bravo_partner_applications WHERE contact_email=${contact.toLowerCase()} AND created_at>now()-interval '24 hours')<3
  RETURNING id`;
  if(!saved.length)return res.status(429).json({ok:false,error:'Se alcanzó el límite de solicitudes para este correo. Intenta mañana.'});
  return res.status(202).json({ok:true,message:'Solicitud recibida para revisión. No implica aprobación ni suscripción.'});
 }catch{console.error('partner application failed');return res.status(503).json({ok:false,error:'No se pudo guardar la solicitud.'});}
 };
}
export default createPartnerApplicationHandler();
