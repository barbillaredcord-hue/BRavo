import { interpretNeed, rankListing } from '../lib/companion.js';
import { neon } from '@neondatabase/serverless';
import { listPilotCatalog,listPilotServices } from '../lib/pilotMarketplace.js';



const seed = [
  ['north-fight-lab','North Fight Lab','Entrenamiento','Muay Thai · San Nicolás','Principiantes · desde $850/mes','Clases guiadas para empezar desde cero, técnica, condición física y comunidad.','entrenar muay thai ejercicio gimnasio defensa personal condicion fisica clases principiante'],
  ['distrito-combat','Distrito Combat','Entrenamiento','MMA · Monterrey','MMA + grappling · prueba gratuita','Alternativa para explorar striking y suelo antes de elegir una disciplina.','mma grappling boxeo entrenamiento combate gimnasio ejercicio'],
  ['coach-daniel','Coach Daniel M.','Entrenamiento','Entrenador independiente','Sesiones 1 a 1','Acompañamiento individual para objetivos físicos y técnicos específicos.','coach entrenador personal ejercicio acondicionamiento entrenamiento'],
  ['ruta-legal','Ruta legal BRavo','Legal','Orientación inicial','Aclara el tipo de situación','Primera orientación para entender qué especialidad o profesional puede ayudarte.','legal abogado asesoria problema contrato familiar laboral mercantil'],
  ['lex-norte','Lex Norte','Legal','Derecho laboral','Consulta presencial o videollamada','Orientación en trabajo, contratos, terminación laboral y relaciones laborales.','abogado laboral trabajo contrato despido empleo legal'],
  ['punto-juridico','Punto Jurídico','Legal','Derecho familiar','Asesoría · Monterrey','Atención para asuntos familiares y representación jurídica.','abogado familiar divorcio custodia pension legal'],
  ['estudio-nexo','Estudio Nexo','Publicidad','Marketing y contenido','Contenido · campañas · diseño','Ayuda a negocios que necesitan visibilidad, contenido y campañas.','publicidad marketing redes clientes contenido diseño negocio ventas'],
  ['br-tu-negocio','BRTuNegocio','Operación','ERP para negocio','Inventario · compras · ventas','Control operativo para empresas que necesitan ordenar inventario, compras y ventas.','negocio administrar inventario compras ventas erp operacion control'],
  ['red-industrial','Red Industrial Norte','Proveedores','Red B2B','Materiales y suministros','Conecta negocios con proveedores y opciones de abastecimiento.','proveedor materiales suministros mayoreo negocio b2b compras'],
  ['obra-conecta','Obra Conecta','Construcción','Casa y proyectos','Materiales · oficios · instalación','Opciones para remodelación, materiales, técnicos y oficios.','casa construir remodelar materiales instalacion tecnico carpinteria vidrio aluminio'],
  ['mercado-local','Mercado Local BRavo','Productos','Productos locales','Comparar opciones cercanas','Descubre productos por necesidad y compara condiciones antes de comprar.','comprar producto tienda precio comparar local']
];

async function getDemoListings(sql){
 const table=await sql`SELECT to_regclass('public.bravo_listings') AS listings`;
 if(!table[0]?.listings)return seed.map(([id,name,category,type,reference,reason,search_text])=>({id,name,category,type,reference,reason,search_text}));
 return await sql`SELECT id,name,category,type,reference,reason,search_text
   FROM bravo_listings WHERE active=true ORDER BY created_at ASC`;
}

async function getApprovedPartners(sql){
  // Migration 003 may not have been applied yet. Keep demo search working.
  const availability=await sql`SELECT to_regclass('public.bravo_partners') AS partners, to_regclass('public.bravo_partner_services') AS services, to_regclass('public.bravo_partner_domains') AS domains, to_regclass('public.bravo_pilot_profiles') AS pilot`;
  if(!availability[0]?.partners||!availability[0]?.services||!availability[0]?.domains)return [];
  const rows=await sql`
    SELECT s.id::text AS id,p.display_name AS name,s.category,
      s.title AS type, 'Servicio publicado'::text AS reference,
      s.description AS reason,
      (p.display_name || ' ' || s.title || ' ' || s.category || ' ' || s.description) AS search_text,
      p.id::text AS partner_id
    FROM bravo_partner_services s
    JOIN bravo_partners p ON p.id=s.partner_id
    WHERE p.status='approved' AND s.active=true
      AND EXISTS (SELECT 1 FROM bravo_partner_domains d WHERE d.partner_id=p.id AND d.verified_at IS NOT NULL)
    ORDER BY s.created_at DESC LIMIT 250
  `;
  const pilot=availability[0]?.pilot?await listPilotServices(sql):[];
  const pilotIds=new Set(pilot.map(r=>r.partner_id));
  return [...pilot.map(r=>({...r,id:'pilot:'+r.service_id,source:'pilot',verified:false})),
    ...rows.filter(r=>!pilotIds.has(r.partner_id)).map(r=>({...r,id:'partner:'+r.id,source:'partner',verified:false,quotes_enabled:false}))];
}
async function getPublicCatalog(req,res,sql){
 const id=typeof req.query?.id==='string'?req.query.id:'';
 if((req.query?.id!==undefined&&typeof req.query.id!=='string')||(id&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))return res.status(400).json({ok:false,error:'Identificador inválido'});
 const t=await sql`SELECT to_regclass('public.bravo_partners') AS p,to_regclass('public.bravo_partner_services') AS s,to_regclass('public.bravo_partner_domains') AS d,to_regclass('public.bravo_pilot_profiles') AS pilot`;
 if(!t[0]?.p||!t[0]?.s||!t[0]?.d)return res.status(200).json({ok:true,partners:[],notice:'Catálogo aún no habilitado'});
 const partners=await sql`
 SELECT p.id,p.display_name,p.description,p.website_url,
 (SELECT array_agg(lower(d.hostname)) FROM bravo_partner_domains d WHERE d.partner_id=p.id AND d.verified_at IS NOT NULL) AS verified_hosts,
 (SELECT json_agg(json_build_object('id',s.id,'title',s.title,'description',s.description,'category',s.category) ORDER BY s.created_at)
 FROM bravo_partner_services s WHERE s.partner_id=p.id AND s.active=true) AS services
 FROM bravo_partners p WHERE p.status='approved'
 AND (${id}='' OR p.id::text=${id})
 AND EXISTS(SELECT 1 FROM bravo_partner_domains d WHERE d.partner_id=p.id AND d.verified_at IS NOT NULL)
 AND EXISTS(SELECT 1 FROM bravo_partner_services s WHERE s.partner_id=p.id AND s.active=true)
 ORDER BY p.created_at DESC LIMIT 100`;
 const pilot=t[0]?.pilot?await listPilotCatalog(sql,id):[];
 const pilotIds=new Set(pilot.map(p=>p.id));
 if(id&&!partners.length&&!pilot.length)return res.status(404).json({ok:false,error:'Proveedor no disponible'});
 const safePartners=partners.filter(p=>!pilotIds.has(p.id)).map(({verified_hosts,website_url,...p})=>{
  let verifiedUrl=null;
  try{const url=new URL(website_url);if(url.protocol==='https:'&&!url.username&&!url.password&&verified_hosts?.includes(url.hostname.toLowerCase()))verifiedUrl=url.href;}catch{}
  return {...p,website_url:verifiedUrl,profile_type:'external',quotes_enabled:false};
 });
 return res.status(200).json({ok:true,partners:[...pilot.map(p=>({...p,profile_type:'pilot',website_url:null})),...safePartners]});
}
export function createSearchHandler(connect=()=>neon(process.env.DATABASE_URL)){return async function handler(req,res){
  if(req.method!=='GET'){
    res.setHeader('Allow','GET');
    return res.status(405).json({ok:false,error:'Method not allowed'});
  }
  try{
    if(req.query?.catalog==='1')return await getPublicCatalog(req,res,connect());
    const q=typeof req.query?.q==='string'?req.query.q.trim().toLowerCase().slice(0,200):'';
    if(!q) return res.status(400).json({ok:false,error:'Missing query'});
    const sql=connect();
    const need=interpretNeed(q);
    const [rows,partnerRows]=await Promise.all([getDemoListings(sql),getApprovedPartners(sql)]);
    const all=[...partnerRows,...rows.map(r=>({...r,source:'demo',verified:false}))];
    const scored=all.map(r=>({...r,score:rankListing(r,need,q)}))
      .filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,6);
    return res.status(200).json({
      ok:true,query:q,
      interpretation:need.category
        ? 'Entendimos una posible ruta: '+need.goal+'. Puedes explorar otras alternativas.'
        : 'Necesitamos un poco más de contexto para orientar tu búsqueda.',
      companion:need,
      results:scored.map(({search_text,score,...r})=>r),
      catalog:{approvedPartners:new Set(partnerRows.map(r=>r.partner_id)).size,demoResults:scored.filter(r=>r.source==='demo').length}
    });
  }catch(error){
    console.error('bravo search failed',error);
    return res.status(500).json({ok:false,error:'Unable to search'});
  }
}}
export default createSearchHandler();
