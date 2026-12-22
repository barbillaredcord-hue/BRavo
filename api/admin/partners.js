import { neon } from '@neondatabase/serverless';
import { authorizeAdmin } from '../../lib/adminAuth.js';
import { businessReady, listBusinessAccess, manageBusinessAccess } from '../../lib/businessAdmin.js';
import { pilotSchemaReady,listPilotAdmin,changePilotPublication,enrollCompany } from '../../lib/pilotMarketplace.js';
import { PARTNER_PHONE_CONSENT } from '../../lib/contactPhone.js';
const sql=neon(process.env.DATABASE_URL);
const json=(res,status,body)=>res.status(status).json(body);
const clean=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function partnerEditor(req,res,admin){
 const sql=neon(process.env.DATABASE_URL);
  const t=await sql`SELECT to_regclass('public.bravo_partners') AS partners,to_regclass('public.bravo_partner_services') AS services`;
  if(!t[0]?.partners||!t[0]?.services)return res.status(409).json({ok:false,error:'Falta aplicar la migración 003_bravo_partners.sql en Neon.'});
  if(req.method==='GET'){
   const partners=await sql`SELECT id,display_name,description,website_url,status,created_at FROM bravo_partners ORDER BY created_at DESC LIMIT 100`;
   const services=await sql`SELECT id,partner_id,title,description,category,active FROM bravo_partner_services ORDER BY created_at DESC LIMIT 300`;
   const pilotReady=await pilotSchemaReady(sql);
   const pilots=pilotReady?await listPilotAdmin(sql):[];
   const accessReady=await businessReady(sql);
   const access=accessReady?await listBusinessAccess(sql):{members:[],invites:[]};
   return res.status(200).json({ok:true,partners,services,pilotReady,pilots,accessReady,access});
  }
  if(req.headers.origin!==process.env.BRAVO_WEBAUTHN_ORIGIN)return res.status(403).json({ok:false,error:'Origen no autorizado'});
  if(Number(req.headers['content-length']||0)>8192)return res.status(413).json({ok:false,error:'Datos demasiado grandes'});
  const b=req.body||{};
  if(['business_invite','business_revoke','business_cancel_invite'].includes(b.action)){
   await authorizeAdmin(req,{recent:true,db:sql});
   return res.status(200).json({ok:true,...await manageBusinessAccess(sql,b,admin.email)});
  }
  if(b.action==='enroll_company'){
   await authorizeAdmin(req,{recent:true,db:sql});
   if(typeof b.partnerId!=='string'||!uuid.test(b.partnerId)||b.confirmation!=='CONFIRMO_EMPRESA_BRAVO')return res.status(400).json({ok:false,error:'Confirma la empresa revisada'});
   const enrolled=await enrollCompany(sql,{partnerId:b.partnerId});
   if(!enrolled)return res.status(409).json({ok:false,error:'Se requiere un negocio en borrador con servicios y sin perfil previo'});
   return res.status(200).json({ok:true,notice:'Empresa registrada para revisión; no se publicó ni se habilitó acceso'});
  }
  if(['publish_pilot','suspend_pilot'].includes(b.action)){
   const publish=b.action==='publish_pilot';
   if(typeof b.partnerId!=='string'||!uuid.test(b.partnerId)||b.confirmation!=='CONFIRMO_PERFIL_PILOTO')return res.status(400).json({ok:false,error:'Confirma el perfil piloto'});
   if(!await pilotSchemaReady(sql))return res.status(409).json({ok:false,error:'Falta aplicar la migración piloto 005'});
   const changed=await changePilotPublication(sql,{partnerId:b.partnerId,publish,actor:admin.email});
   if(!changed)return res.status(409).json({ok:false,error:'No se pudo cambiar la publicación del piloto'});
   return res.status(200).json({ok:true,notice:publish?'Perfil y cotizaciones piloto publicados':'Perfil y nuevas cotizaciones pausados'});
  }
  if(b.action==='create_partner'){
   const name=clean(b.name,120),description=clean(b.description,1200),website=clean(b.website,300);
   if(name.length<3)return res.status(400).json({ok:false,error:'El nombre requiere al menos 3 caracteres'});
   if(website){try{const u=new URL(website);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error();}catch{return res.status(400).json({ok:false,error:'Sitio web inválido'});}}
   const rows=await sql`INSERT INTO bravo_partners(legal_name,display_name,description,website_url,status) VALUES(${name},${name},${description},${website||null},'draft') RETURNING id,status`;
   return res.status(201).json({ok:true,partner:rows[0],notice:'Borrador creado; no está publicado'});
  }
  if(b.action==='create_service'){
   const id=clean(b.partnerId,40),title=clean(b.title,120),category=clean(b.category,80),description=clean(b.description,1000);
   if(!uuid.test(id)||title.length<3||category.length<2)return res.status(400).json({ok:false,error:'Datos del servicio incompletos'});
   const rows=await sql`INSERT INTO bravo_partner_services(partner_id,title,description,category,active)
    SELECT id,${title},${description},${category},false FROM bravo_partners WHERE id=${id} AND status='draft' RETURNING id,active`;
   if(!rows.length)return res.status(409).json({ok:false,error:'El negocio debe estar en borrador'});
   return res.status(201).json({ok:true,service:rows[0],notice:'Servicio guardado inactivo'});
  }
  return res.status(400).json({ok:false,error:'Acción no válida'});
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 const editor=req.query?.editor==='1';
 const allowed=editor?['GET','POST']:['GET','PATCH'];
 if(!allowed.includes(req.method)){res.setHeader('Allow',allowed.join(', '));return json(res,405,{ok:false,error:'Method not allowed'});}
 try{
  const admin=await authorizeAdmin(req);
  if(editor)return await partnerEditor(req,res,admin);
  const table=await sql`SELECT to_regclass('public.bravo_partner_applications') AS table_name`;
  if(!table[0]?.table_name)return req.method==='GET'?json(res,200,{ok:true,applications:[],notice:'Todavía no hay solicitudes.'}):json(res,409,{ok:false,error:'No existe la bandeja de proveedores'});
  if(req.method==='GET'){
   const applications=await sql`SELECT id,business_name,contact_email,CASE WHEN phone_consent_version=${PARTNER_PHONE_CONSENT} AND phone_consented_at IS NOT NULL THEN contact_phone END AS contact_phone,service_description,website_url,status,created_at FROM bravo_partner_applications ORDER BY created_at DESC LIMIT 200`;
   return json(res,200,{ok:true,applications});
  }
  if(req.headers.origin!==process.env.BRAVO_WEBAUTHN_ORIGIN)return json(res,403,{ok:false,error:'Origen no autorizado'});
  const {id,status,confirmation}=req.body||{};
  if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return json(res,400,{ok:false,error:'Identificador inválido'});
  if(!['approved','rejected'].includes(status)||confirmation!=='REVISADO_MANUALMENTE')return json(res,400,{ok:false,error:'Revisión y confirmación explícita requeridas'});
  const changed=await sql`UPDATE bravo_partner_applications SET status=${status} WHERE id=${id} AND status='pending_review' RETURNING id,status`;
  if(!changed.length)return json(res,409,{ok:false,error:'La solicitud ya fue procesada o no existe'});
  console.info('partner application reviewed',{id,status,admin:admin.email});
  return json(res,200,{ok:true,application:changed[0],notice:'Decisión interna; no publica negocios ni activa suscripciones.'});
 }catch(e){if(![401,403,503].includes(e.status))console.error('partner admin request failed');return json(res,[400,401,403,404,409,503].includes(e.status)?e.status:500,{ok:false,error:[400,404,409].includes(e.status)?e.message:'No se pudo completar la operación administrativa'});}
}
