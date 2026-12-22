import { clean,error,validUUID } from './businessAdmin.js';
import { CUSTOMER_CONSENT } from './quotePolicy.js';
import { priceQuote } from './commercialPricing.js';
import { privateWorkspace,PILOT_GIROS } from './erpPersistent.js';
export const commercialActions=['commercial-view','quote-send','quote-accept','quote-reject','quote-withdraw','project-stage'];
const stages=['accepted','planning','in_progress','ready','completed'];
export async function requireCommercialSchema(sql){
 const r=await sql`SELECT to_regclass('public.bravo_commercial_quotes') AS quotes,to_regclass('public.bravo_commercial_projects') AS projects,to_regclass('public.bravo_commercial_events') AS events`;
 if(!r[0]?.quotes||!r[0]?.projects||!r[0]?.events)throw error(503,'Commercial Engine todavía no está habilitado');
}
// Static SQL prefix, parameter-only interpolation; role is selected by the server route.
export function scoped(sql,{side,hash,id},write){
 return (strings,...values)=>{
  // Separate session checks allow locking the authenticated rows for writes.
  const prefix=[
   "WITH customer_auth AS (SELECT c.id AS actor_id,c.id AS customer_id,NULL::uuid AS partner_id FROM bravo_customer_sessions s JOIN bravo_customers c ON c.id=s.customer_id WHERE ",
   "='customer' AND s.token_hash=", " AND s.expires_at>now() AND s.revoked_at IS NULL AND c.revoked_at IS NULL"+(write?" FOR SHARE OF s,c":"")+"), provider_auth AS (SELECT m.id AS actor_id,NULL::uuid AS customer_id,m.partner_id FROM bravo_business_sessions s JOIN bravo_business_members m ON m.id=s.member_id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE ",
   "='provider' AND s.token_hash=", " AND s.expires_at>now() AND s.revoked_at IS NULL AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL"+(write?" FOR SHARE OF s,m,p,pp":"")+"), auth AS (SELECT * FROM customer_auth UNION ALL SELECT * FROM provider_auth), eligible AS (SELECT r.id,a.actor_id,r.status,(p.status='approved' AND pp.published_at IS NOT NULL) AS active FROM bravo_requests r JOIN auth a ON (r.customer_id=a.customer_id OR r.partner_id=a.partner_id) JOIN bravo_partners p ON p.id=r.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE r.id=",
   " AND r.customer_id IS NOT NULL AND r.consent_version=", " AND r.consented_at IS NOT NULL"+(write?" FOR UPDATE OF r FOR SHARE OF p,pp":"")+") "
  ];
  const parts=[...prefix.slice(0,-1),prefix.at(-1)+strings[0],...strings.slice(1)];
  Object.defineProperty(parts,'raw',{value:parts.slice()});
  return sql(parts,side,hash,side,hash,id,CUSTOMER_CONSENT,...values);
 };
}
async function view(sql,scope){
 const rows=await scoped(sql,scope,false)`, offers AS (
 SELECT q.id,q.version,q.currency,q.items,q.total_cents,q.terms,q.valid_until,q.created_at,q.decided_at,
 CASE WHEN q.status='sent' AND q.valid_until<=now() THEN 'expired' ELSE q.status END AS status
 FROM bravo_commercial_quotes q JOIN eligible e ON e.id=q.request_id
 ), timeline AS (
 SELECT v.event,v.actor_type,v.stage,v.note,v.created_at,q.version FROM bravo_commercial_events v JOIN offers q ON q.id=v.quote_id
 ), project AS (
 SELECT p.id,p.stage,p.created_at,p.updated_at,p.quote_id FROM bravo_commercial_projects p JOIN eligible e ON e.id=p.request_id
 )
 SELECT EXISTS(SELECT 1 FROM auth) AS authenticated,EXISTS(SELECT 1 FROM eligible) AS eligible,
 COALESCE((SELECT active FROM eligible),false) AS active,
 COALESCE((SELECT active AND status<>'Cerrada' FROM eligible),false) AS open,
 (SELECT COALESCE(json_agg(x ORDER BY x.version DESC),'[]'::json) FROM (SELECT * FROM offers ORDER BY version DESC LIMIT 30) x) AS quotes,
 (SELECT row_to_json(project) FROM project) AS project,
 (SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC),'[]'::json) FROM (SELECT * FROM timeline ORDER BY created_at DESC LIMIT 100) x) AS timeline`;
 const r=rows[0];if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.eligible)throw error(404,'Expediente comercial no disponible');
 return {commercial:{active:r.active,open:r.open,quotes:r.quotes,project:r.project,timeline:r.timeline}};
}

 // A previously shared, sent ERP draft is the provider's authorization.
 // Never overwrite a project link, including a manually disabled one.
 export async function recoverAcceptedErpLink(sql,scope,quoteId){
  const [schema]=await sql`SELECT to_regclass('public.bravo_erp_quote_drafts') drafts,to_regclass('public.bravo_erp_project_links') links,to_regclass('public.bravo_erp_pair_events') pairing`;
  if(!schema?.drafts||!schema.links||!schema.pairing)return;
  await scoped(sql,scope,true)`, target AS (
   SELECT p.id project_id,c.id connection_id,c.workspace_id,d.external_quote_id,d.shared_by
   FROM eligible e JOIN bravo_requests r ON r.id=e.id
   JOIN bravo_commercial_projects p ON p.request_id=r.id
   JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=r.id
   JOIN bravo_erp_quote_drafts d ON d.request_id=r.id AND d.sent_quote_id=q.id
   JOIN bravo_erp_connections c ON c.id=d.connection_id AND c.workspace_id=d.workspace_id AND c.partner_id=r.partner_id
   JOIN bravo_business_members m ON m.id=d.shared_by AND m.partner_id=r.partner_id
   JOIN bravo_business_members issuer ON issuer.id=c.issued_by AND issuer.partner_id=r.partner_id
   WHERE e.active AND q.id=${quoteId}::uuid AND q.status='accepted' AND p.delivery_confirmed_at IS NULL
   AND d.shared AND d.external_quote_id IS NOT NULL AND d.total_cents=q.total_cents
   AND c.paired_at IS NOT NULL AND c.paired_by_erp_user IS NOT NULL
   AND m.revoked_at IS NULL AND issuer.revoked_at IS NULL
   AND c.partner_id=ANY(${Object.keys(PILOT_GIROS)}::uuid[]) AND c.workspace_id=${privateWorkspace()}::uuid
   FOR SHARE OF c,d,m,issuer
  ), changed AS (
   INSERT INTO bravo_erp_project_links(project_id,connection_id,workspace_id,enabled,linked_by,external_quote_id)
   SELECT project_id,connection_id,workspace_id,true,shared_by,external_quote_id FROM target
   ON CONFLICT DO NOTHING RETURNING project_id,connection_id,linked_by
  ), audit AS (
   INSERT INTO bravo_erp_events(connection_id,project_id,member_id,event)
   SELECT connection_id,project_id,linked_by,'project_shared' FROM changed
   UNION ALL SELECT connection_id,project_id,linked_by,'quote_linked' FROM changed
   RETURNING id
  ) SELECT count(*) FROM audit`;
 }

async function mutate(sql,scope,b){
 const {side}=scope,action=b.action;
 if((['quote-send','quote-withdraw','project-stage'].includes(action)&&side!=='provider')||(['quote-accept','quote-reject'].includes(action)&&side!=='customer'))throw error(403,'Operación no autorizada');
 let items=[],total=0,days=1,terms='',quoteId=null,nonce=null,stage=null,note='';
 if(action==='quote-send'){
  if(!validUUID(b.clientOperationId)||!Number.isInteger(b.validityDays)||b.validityDays<1||b.validityDays>30)throw error(400,'Vigencia o identificador inválido');
  const price=priceQuote(b.items);items=price.items;total=price.total_cents;days=b.validityDays;terms=clean(b.terms??'',1000);nonce=b.clientOperationId;
  if(terms===null)throw error(400,'Condiciones demasiado largas');
 }else if(action==='project-stage'){
  stage=b.stage;note=clean(b.note??'',500);
  if(!stages.slice(1).includes(stage)||note===null)throw error(400,'Etapa o nota inválida');
 }else{
  if(!validUUID(b.quoteId))throw error(400,'Presupuesto inválido');quoteId=b.quoteId;
  if(action==='quote-accept'&&b.confirm!==true)throw error(400,'Confirma la aceptación del presupuesto');
  if(action==='quote-reject'&&b.confirm!==true)throw error(400,'Confirma el rechazo del presupuesto');
  if(action==='quote-withdraw'&&b.confirm!==true)throw error(400,'Confirma retirar el presupuesto');
 }
 const desired=action==='quote-accept'?'accepted':action==='quote-reject'?'rejected':'withdrawn';
 const nextFrom=stages[stages.indexOf(stage)-1]||null;
 const r=(await scoped(sql,scope,true)`, prior AS (
  SELECT q.id FROM bravo_commercial_quotes q JOIN eligible e ON q.request_id=e.id
  WHERE ${action}='quote-send' AND q.client_operation_id=${nonce}::uuid AND q.created_by=e.actor_id AND q.items=${JSON.stringify(items)}::jsonb
  AND q.total_cents=${total} AND q.terms=${terms} AND q.validity_days=${days}
 ), inserted AS (
  INSERT INTO bravo_commercial_quotes(request_id,version,created_by,client_operation_id,items,total_cents,terms,validity_days,valid_until)
  SELECT e.id,COALESCE((SELECT max(version) FROM bravo_commercial_quotes WHERE request_id=e.id),0)+1,e.actor_id,${nonce}::uuid,${JSON.stringify(items)}::jsonb,${total},${terms},${days},now()+${days}*interval '1 day'
  FROM eligible e WHERE ${action}='quote-send' AND e.active AND e.status<>'Cerrada'
   AND NOT EXISTS(SELECT 1 FROM bravo_commercial_quotes q WHERE q.request_id=e.id AND q.status IN ('sent','accepted'))
   AND (SELECT count(*) FROM bravo_commercial_quotes q WHERE q.request_id=e.id)<30
   AND NOT EXISTS(SELECT 1 FROM prior)
  ON CONFLICT DO NOTHING RETURNING id,request_id
 ), decision AS (
  UPDATE bravo_commercial_quotes q SET status=${desired},decided_at=now()
  FROM eligible e WHERE ${action} IN ('quote-accept','quote-reject','quote-withdraw') AND e.active
   AND q.request_id=e.id AND q.id=${quoteId}::uuid AND q.status='sent'
   AND (${action}='quote-withdraw' OR (q.valid_until>now() AND e.status<>'Cerrada'))
  RETURNING q.id,q.request_id,q.status
 ), decided_before AS (
  SELECT q.id FROM bravo_commercial_quotes q JOIN eligible e ON e.id=q.request_id
   WHERE ${action} IN ('quote-accept','quote-reject','quote-withdraw') AND q.id=${quoteId}::uuid AND q.status=${desired}
 ), project_created AS (
  INSERT INTO bravo_commercial_projects(request_id,quote_id)
  SELECT request_id,id FROM decision WHERE status='accepted' RETURNING id,request_id,quote_id
 ), project_changed AS (
  UPDATE bravo_commercial_projects p SET stage=${stage},updated_at=now()
  FROM eligible e WHERE ${action}='project-stage' AND e.active AND p.request_id=e.id AND p.stage=${nextFrom}
  RETURNING p.id,p.request_id,p.quote_id,p.stage
 ), lead_changed AS (
  UPDATE bravo_requests r SET status=CASE WHEN EXISTS(SELECT 1 FROM project_changed WHERE stage='completed') THEN 'Cerrada' ELSE 'En proceso' END
  WHERE r.id IN(SELECT request_id FROM inserted UNION ALL SELECT request_id FROM project_created UNION ALL SELECT request_id FROM project_changed)
  RETURNING r.id
 ), event_data AS (
  SELECT id AS quote_id,'quote_sent'::text AS event,NULL::text AS stage,''::text AS note FROM inserted
  UNION ALL SELECT id,'quote_'||status,NULL,'' FROM decision
  UNION ALL SELECT quote_id,'project_stage',stage,${note} FROM project_changed
 ), audit AS (
  INSERT INTO bravo_commercial_events(quote_id,event,actor_type,actor_id,stage,note)
  SELECT v.quote_id,v.event,${side},e.actor_id,v.stage,v.note FROM event_data v CROSS JOIN eligible e RETURNING id
 )
 SELECT EXISTS(SELECT 1 FROM auth) AS authenticated,EXISTS(SELECT 1 FROM eligible) AS eligible,
 COALESCE((SELECT id FROM inserted),(SELECT id FROM prior),(SELECT id FROM decision),(SELECT id FROM decided_before),(SELECT id FROM project_changed)) AS result,
 (SELECT count(*)::int FROM audit) AS events`)[0];
 if(!r?.authenticated)throw error(401,'Sesión no válida');
 if(!r.eligible)throw error(404,'Expediente comercial no disponible');
 if(!r.result)throw error(409,'La operación no está disponible: revisa la vigencia, el estado o si ya existe un presupuesto activo');
 if(action==='quote-accept')await recoverAcceptedErpLink(sql,scope,quoteId);
 return {notice:action==='quote-send'?'Presupuesto enviado':action==='project-stage'?'Etapa actualizada':'Decisión registrada',...await view(sql,scope)};
}
export async function commercial(sql,{side,hash,body}){
 if(!['provider','customer'].includes(side)||typeof body.id!=='string'||!body.id||body.id.length>100||!commercialActions.includes(body.action))throw error(400,'Expediente inválido');
 await requireCommercialSchema(sql);
 const scope={side,hash,id:body.id};
 if(body.action==='commercial-view')return view(sql,scope);
 return mutate(sql,scope,body);
}
