import { clean,digest,error,secret,validSecret,validUUID } from './businessAdmin.js';
import { scoped } from './commercialEngine.js';
import { CUSTOMER_CONSENT } from './quotePolicy.js';
import { machineScope } from './erpMachineScope.js';
import { allowedWorkspace,privateWorkspace,PILOT_GIROS,verifyErpEnvelope,persistentConnections,pairErp,disconnectErp,reserveMutation } from './erpPersistent.js';
import { draftActions,draftMachineActions,providerDraft,machineDraft } from './erpQuoteBridge.js';

export const bridgeActions=['bridge-view','bridge-token','bridge-revoke','bridge-disconnect','bridge-status','bridge-share',...draftActions];
export const machineActions=['bridge-list','bridge-associate','bridge-publish',...draftMachineActions];
export const ERP_STATES=['pending','cutting','fabricating','assembly','ready','installing','delivered','rejected'];
async function requireSchema(sql){
 const [r]=await sql`SELECT to_regclass('public.bravo_erp_connections') connections,to_regclass('public.bravo_erp_project_links') links,to_regclass('public.bravo_erp_events') events`;
 if(!r?.connections||!r.links||!r.events)throw error(503,'ERP Bridge todavía no está habilitado');
}
function providerScope(sql,hash,write=false){
 return (strings,...values)=>{
  const prefix=["WITH auth AS (SELECT m.id actor_id,m.partner_id,s.created_at session_created FROM bravo_business_sessions s JOIN bravo_business_members m ON m.id=s.member_id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE s.token_hash=", " AND s.expires_at>now() AND s.revoked_at IS NULL AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL"+(write?" FOR SHARE OF s,m,p,pp":"")+") "];
  const parts=[prefix[0],prefix[1]+strings[0],...strings.slice(1)];Object.defineProperty(parts,'raw',{value:parts.slice()});return sql(parts,hash,...values);
 };
}
async function connectionView(sql,hash){
 const [r]=await providerScope(sql,hash)`
 SELECT EXISTS(SELECT 1 FROM auth) authenticated,
 (SELECT json_build_object('id',c.id,'workspace_id',c.workspace_id,'expires_at',c.expires_at,'paired_at',c.paired_at,'connected',c.paired_at IS NOT NULL AND c.paired_by_erp_user IS NOT NULL AND issuer.revoked_at IS NULL,'token_active',COALESCE(c.expires_at>now() AND c.token_hash IS NOT NULL AND issuer.revoked_at IS NULL,false),'shared_projects',(SELECT count(*) FROM bravo_erp_project_links l WHERE l.connection_id=c.id AND l.enabled)) FROM bravo_erp_connections c JOIN auth a ON a.partner_id=c.partner_id JOIN bravo_business_members issuer ON issuer.id=c.issued_by) connection`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');return {connection:r.connection};
}
async function issue(sql,hash,b){
 if(!validUUID(b.workspaceId)||b.confirm!==true)throw error(400,'Confirma el workspace de BRTuNegocio');
 const token=secret();
 const [r]=await providerScope(sql,hash,true)`, changed AS (
 INSERT INTO bravo_erp_connections(partner_id,workspace_id,issued_by,token_hash,expires_at)
 SELECT a.partner_id,${b.workspaceId}::uuid,a.actor_id,${digest(token)},now()+interval '30 minutes' FROM auth a WHERE a.session_created>now()-interval '5 minutes'
 AND ((a.partner_id IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002') AND ${b.workspaceId}::uuid=${privateWorkspace()}::uuid) OR (a.partner_id NOT IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002') AND ${b.workspaceId}::uuid<>${privateWorkspace()}::uuid))
 ON CONFLICT(partner_id) DO UPDATE SET issued_by=EXCLUDED.issued_by,token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at,updated_at=now()
 WHERE bravo_erp_connections.workspace_id=EXCLUDED.workspace_id AND bravo_erp_connections.paired_at IS NULL RETURNING id,issued_by,expires_at
 ), audit AS (INSERT INTO bravo_erp_events(connection_id,member_id,event) SELECT id,issued_by,'token_issued' FROM changed RETURNING id)
 SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM auth WHERE session_created>now()-interval '5 minutes') recent,(SELECT expires_at FROM changed) expires_at`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.recent)throw error(403,'Cierra sesión y vuelve a entrar con tu passkey antes de generar el código');
 if(!r.expires_at)throw error(409,'Este workspace no corresponde a la empresa o la conexión ya está activa.');
 return {token,expiresAt:r.expires_at,...await connectionView(sql,hash)};
}
async function revoke(sql,hash,b){
 if(b.confirm!==true)throw error(400,'Confirma la revocación');
 const [r]=await providerScope(sql,hash,true)`, changed AS (
 UPDATE bravo_erp_connections c SET token_hash=NULL,expires_at=NULL,updated_at=now() FROM auth a WHERE c.partner_id=a.partner_id AND c.token_hash IS NOT NULL RETURNING c.id,a.actor_id
 ), audit AS (INSERT INTO bravo_erp_events(connection_id,member_id,event) SELECT id,actor_id,'token_revoked' FROM changed RETURNING id)
 SELECT EXISTS(SELECT 1 FROM auth) authenticated`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');return {notice:'Código revocado',...await connectionView(sql,hash)};
}
async function projectStatus(sql,scope){
 const [r]=await scoped(sql,scope,false)`, project AS (
 SELECT p.id,p.delivery_confirmed_at,e.active,r.partner_id FROM bravo_commercial_projects p JOIN eligible e ON e.id=p.request_id JOIN bravo_requests r ON r.id=e.id JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=p.request_id AND q.status='accepted'
 ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM project) available,
 (SELECT json_build_object('enabled',l.enabled,'erp_status',l.erp_status,'source_updated_at',l.source_updated_at,'synced_at',l.synced_at) FROM project p JOIN bravo_erp_project_links l ON l.project_id=p.id JOIN bravo_erp_connections c ON c.id=l.connection_id AND c.partner_id=p.partner_id WHERE ${scope.side}='provider' OR l.enabled) link,
 CASE WHEN ${scope.side}='provider' THEN (SELECT json_build_object('workspace_id',c.workspace_id,'external_quote_id',l.external_quote_id,'can_share',p.active AND p.delivery_confirmed_at IS NULL) FROM project p JOIN bravo_erp_connections c ON c.partner_id=p.partner_id LEFT JOIN bravo_erp_project_links l ON l.project_id=p.id AND l.connection_id=c.id) ELSE NULL END management`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.available)throw error(404,'Proyecto no disponible');return {link:r.link,management:r.management};
}
async function share(sql,scope,b){
 if(scope.side!=='provider')throw error(403,'Operación no autorizada');
 if(typeof b.enabled!=='boolean'||b.confirm!==true)throw error(400,'Confirma el cambio de acceso al expediente');
 const [r]=await scoped(sql,scope,true)`, target AS (
 SELECT p.id,c.id connection_id,c.workspace_id,e.actor_id FROM bravo_commercial_projects p JOIN eligible e ON e.id=p.request_id JOIN bravo_requests r ON r.id=e.id JOIN bravo_erp_connections c ON c.partner_id=r.partner_id JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=p.request_id AND q.status='accepted' WHERE e.active AND (NOT ${b.enabled}::boolean OR p.delivery_confirmed_at IS NULL)
 ), changed AS (
 INSERT INTO bravo_erp_project_links(project_id,connection_id,workspace_id,enabled,linked_by)
 SELECT t.id,t.connection_id,t.workspace_id,${b.enabled},t.actor_id FROM target t WHERE ${b.enabled}::boolean OR EXISTS(SELECT 1 FROM bravo_erp_project_links l WHERE l.project_id=t.id)
 ON CONFLICT(project_id) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=now(),linked_by=EXCLUDED.linked_by WHERE bravo_erp_project_links.connection_id=EXCLUDED.connection_id AND bravo_erp_project_links.enabled IS DISTINCT FROM EXCLUDED.enabled RETURNING project_id,connection_id,linked_by
 ), audit AS (INSERT INTO bravo_erp_events(connection_id,project_id,member_id,event) SELECT connection_id,project_id,linked_by,CASE WHEN ${b.enabled}::boolean THEN 'project_shared' ELSE 'project_unshared' END FROM changed RETURNING id)
 SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM target) available`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.available)throw error(409,'Proyecto o conexión no disponible');
 return {notice:b.enabled?'Proyecto disponible en BRTuNegocio':'Proyecto retirado del puente',...await projectStatus(sql,scope)};
}
export async function erpBridge(sql,{side,hash,body}){
 if(!bridgeActions.includes(body.action)||!['provider','customer'].includes(side))throw error(400,'Operación inválida');
 await requireSchema(sql);
 if(draftActions.includes(body.action))return providerDraft(sql,{side,hash,body});
 if(['bridge-view','bridge-token','bridge-revoke','bridge-disconnect'].includes(body.action)){
  if(side!=='provider')throw error(403,'Operación no autorizada');
  if(body.action==='bridge-token'){try{return await issue(sql,hash,body)}catch(e){if(e.code==='23505')throw error(409,'Workspace reservado para otra empresa');throw e}}
  if(body.action==='bridge-revoke')return revoke(sql,hash,body);
  if(body.action==='bridge-disconnect'){
   if(body.confirm!==true)throw error(400,'Confirma la desvinculación');
   const [r]=await providerScope(sql,hash,true)`, changed AS (
   UPDATE bravo_erp_connections c SET paired_at=NULL,paired_by_erp_user=NULL,token_hash=NULL,expires_at=NULL,updated_at=now() FROM auth a WHERE c.partner_id=a.partner_id AND c.paired_at IS NOT NULL RETURNING c.id,a.actor_id
   ), audit AS (INSERT INTO bravo_erp_pair_events(connection_id,event,provider_member_id) SELECT id,'provider_disconnected',actor_id FROM changed)
   SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM changed) saved`;
   if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.saved)throw error(404,'Conexión no disponible');return {notice:'Conexión permanente desvinculada',...await connectionView(sql,hash)};
  }
  return connectionView(sql,hash);
 }
 if(typeof body.id!=='string'||!body.id||body.id.length>100)throw error(400,'Proyecto inválido');
 const scope={side,hash,id:body.id};
 return body.action==='bridge-share'?share(sql,scope,body):projectStatus(sql,scope);
}
// Dedicated server-to-server bearer capability, no browser cookies, no cross-origin requests.
async function list(sql,token,b){
 if(b.cursor!=null&&!validUUID(b.cursor))throw error(400,'Cursor inválido');
 const [r]=await machineScope(sql,token,b.workspaceId)`, projects AS (
 SELECT p.id project_id,r.id request_id,r.need,p.stage,p.delivery_confirmed_at,q.id quote_id,q.version,q.currency,q.total_cents,q.items,l.external_quote_id,(SELECT d.external_quote_id FROM bravo_erp_quote_drafts d WHERE d.sent_quote_id=q.id AND d.connection_id=a.connection_id) AS imported_quote_id,l.erp_status,l.source_updated_at,l.synced_at
 FROM auth a JOIN bravo_erp_project_links l ON l.connection_id=a.connection_id AND l.workspace_id=a.workspace_id JOIN bravo_commercial_projects p ON p.id=l.project_id JOIN bravo_requests r ON r.id=p.request_id AND r.partner_id=a.partner_id JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=r.id AND q.status='accepted'
 WHERE l.enabled AND r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL AND (${b.cursor??null}::uuid IS NULL OR p.id>${b.cursor??null}::uuid) ORDER BY p.id LIMIT 51
 ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,(SELECT json_build_object('partner_id',partner_id,'workspace_id',workspace_id,'name',display_name) FROM auth) connection,(SELECT COALESCE(json_agg(x ORDER BY x.project_id),'[]'::json) FROM projects x) projects`;
 if(!r?.authenticated)throw error(401,'Código inválido, vencido o revocado');
 const projects=r.projects.slice(0,50);
 return {version:1,connection:r.connection,projects,nextCursor:r.projects.length>50?projects.at(-1).project_id:null};
}
async function mutateMachine(sql,token,b){
 if(!validUUID(b.projectId)||!validUUID(b.externalQuoteId)||!Number.isSafeInteger(b.totalCents)||b.totalCents<1||b.totalCents>1000000000)throw error(400,'Proyecto, cotización o total inválido');
 const publish=b.action==='bridge-publish';
 let state=null,sourceOrder=null,sourceTime=null;
 if(publish){
  state=b.status;sourceOrder=b.sourceOrderId;
  if(!ERP_STATES.includes(state)||!validUUID(sourceOrder)||typeof b.sourceUpdatedAt!=='string')throw error(400,'Avance inválido');
  const d=new Date(b.sourceUpdatedAt);if(!Number.isFinite(+d)||d.toISOString()!==b.sourceUpdatedAt||+d>Date.now()+5*60000||+d<0)throw error(400,'Fecha de avance inválida');sourceTime=d.toISOString();
 }
 const [r]=await machineScope(sql,token,b.workspaceId,true)`, target AS (
 SELECT l.project_id,l.connection_id,l.external_quote_id,l.erp_status,l.source_order_id,l.source_updated_at,a.actor_id,a.workspace_id
 FROM auth a JOIN bravo_erp_project_links l ON l.connection_id=a.connection_id AND l.workspace_id=a.workspace_id JOIN bravo_commercial_projects p ON p.id=l.project_id JOIN bravo_requests r ON r.id=p.request_id AND r.partner_id=a.partner_id JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=r.id AND q.status='accepted'
 WHERE p.id=${b.projectId}::uuid AND l.enabled AND p.delivery_confirmed_at IS NULL AND r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL AND q.total_cents=${b.totalCents} AND NOT EXISTS(SELECT 1 FROM bravo_erp_quote_drafts d WHERE d.workspace_id=a.workspace_id AND ((d.sent_quote_id=q.id AND d.external_quote_id IS DISTINCT FROM ${b.externalQuoteId}::uuid) OR (d.external_quote_id=${b.externalQuoteId}::uuid AND d.sent_quote_id IS DISTINCT FROM q.id))) FOR UPDATE OF r,l FOR SHARE OF p
 ), prior AS (
 SELECT project_id FROM target t WHERE t.external_quote_id=${b.externalQuoteId}::uuid AND (NOT ${publish}::boolean OR (t.source_order_id=${sourceOrder}::uuid AND t.erp_status=${state} AND t.source_updated_at=${sourceTime}::timestamptz))
 ), changed AS (
 UPDATE bravo_erp_project_links l SET external_quote_id=${b.externalQuoteId}::uuid,
  erp_status=CASE WHEN ${publish}::boolean THEN ${state} ELSE l.erp_status END,
  source_order_id=CASE WHEN ${publish}::boolean THEN ${sourceOrder}::uuid ELSE l.source_order_id END,
  source_updated_at=CASE WHEN ${publish}::boolean THEN ${sourceTime}::timestamptz ELSE l.source_updated_at END,
  synced_at=CASE WHEN ${publish}::boolean THEN now() ELSE l.synced_at END,updated_at=now()
 FROM target t WHERE l.project_id=t.project_id AND l.enabled AND NOT EXISTS(SELECT 1 FROM prior)
 AND ((NOT ${publish}::boolean AND l.external_quote_id IS NULL AND NOT EXISTS(SELECT 1 FROM bravo_erp_project_links other WHERE other.workspace_id=t.workspace_id AND other.external_quote_id=${b.externalQuoteId}::uuid))
 OR (${publish}::boolean AND l.external_quote_id=${b.externalQuoteId}::uuid AND (l.source_updated_at IS NULL OR l.source_updated_at<${sourceTime}::timestamptz)))
 RETURNING l.project_id,l.connection_id,t.actor_id,l.erp_status
 ), audit AS (
 INSERT INTO bravo_erp_events(connection_id,project_id,member_id,event,erp_status)
 SELECT connection_id,project_id,actor_id,CASE WHEN ${publish}::boolean THEN 'progress_synced' ELSE 'quote_linked' END,CASE WHEN ${publish}::boolean THEN erp_status ELSE NULL END FROM changed RETURNING id
 )
 SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM target) available,EXISTS(SELECT 1 FROM prior) OR EXISTS(SELECT 1 FROM changed) saved`;
 if(!r?.authenticated)throw error(401,'Código inválido, vencido o revocado');if(!r.available)throw error(404,'Proyecto no disponible o total distinto');if(!r.saved)throw error(409,'Vínculo existente, cotización ya asociada o avance desactualizado');
 return {notice:publish?'Avance registrado':'Cotización asociada',version:1};
}
export async function machineBridge(sql,{token,body}){
 if(!validSecret(token))throw error(401,'Código inválido, vencido o revocado');
 if(!machineActions.includes(body.action)||!validUUID(body.workspaceId))throw error(400,'Solicitud de integración inválida');
 await requireSchema(sql);
 if(body.action==='bridge-list')return list(sql,token,body);
 try{return draftMachineActions.includes(body.action)?await machineDraft(sql,token,body):await mutateMachine(sql,token,body)}catch(e){if(e.code==='23505')throw error(409,'Cotización ya asociada');throw e}
}

// Signed ERP requests are only accepted from the trusted server after it verifies a live ERP workspace membership.

 // Recover only previously shared imported quotes for the authenticated pilot workspace.
 async function recoverHistoricalLinks(sql,auth,workspace){
  await machineScope(sql,auth,workspace,true)`, target AS (
   SELECT p.id project_id,a.connection_id,a.workspace_id,d.external_quote_id,d.shared_by
   FROM auth a JOIN bravo_erp_quote_drafts d ON d.connection_id=a.connection_id AND d.workspace_id=a.workspace_id
   JOIN bravo_requests r ON r.id=d.request_id AND r.partner_id=a.partner_id
   JOIN bravo_commercial_projects p ON p.request_id=r.id AND p.quote_id=d.sent_quote_id
   JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=r.id
   JOIN bravo_business_members m ON m.id=d.shared_by AND m.partner_id=a.partner_id
   WHERE d.shared AND d.external_quote_id IS NOT NULL AND q.status='accepted' AND q.total_cents=d.total_cents
   AND p.delivery_confirmed_at IS NULL AND m.revoked_at IS NULL
   AND r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL
   AND a.workspace_id=${privateWorkspace()}::uuid AND a.partner_id=ANY(${Object.keys(PILOT_GIROS)}::uuid[])
   AND NOT EXISTS(SELECT 1 FROM bravo_erp_project_links l WHERE l.project_id=p.id)
   ORDER BY p.id LIMIT 50
  ), changed AS (
   INSERT INTO bravo_erp_project_links(project_id,connection_id,workspace_id,enabled,linked_by,external_quote_id)
   SELECT project_id,connection_id,workspace_id,true,shared_by,external_quote_id FROM target
   ON CONFLICT DO NOTHING RETURNING project_id,connection_id,linked_by
  ), audit AS (
   INSERT INTO bravo_erp_events(connection_id,project_id,member_id,event)
   SELECT connection_id,project_id,linked_by,'project_shared' FROM changed
   UNION ALL SELECT connection_id,project_id,linked_by,'quote_linked' FROM changed RETURNING id
  ) SELECT count(*) FROM audit`;
 }

export async function persistentMachineBridge(sql,{headers,body}){
 const auth=verifyErpEnvelope(headers,body);
 await requireSchema(sql);
 await reserveMutation(sql,body);
 if(body.action==='bridge-connections')return persistentConnections(sql,body);
 if(body.action==='bridge-pair')return pairErp(sql,body);
 if(body.action==='bridge-disconnect')return disconnectErp(sql,body);
 if(!machineActions.includes(body.action)||!validUUID(body.partnerId)||!allowedWorkspace(body.partnerId,body.workspaceId))throw error(400,'Empresa o workspace inválido');
 if(!Object.hasOwn(PILOT_GIROS,body.partnerId)&&['bridge-list','bridge-associate','bridge-publish'].includes(body.action))throw error(403,'Las empresas externas usan solamente el cotizador BRavo');
 if(body.action==='bridge-list'){
  await recoverHistoricalLinks(sql,auth,body.workspaceId);
  return list(sql,auth,body);
 }
 try{return draftMachineActions.includes(body.action)?await machineDraft(sql,auth,body):await mutateMachine(sql,auth,body)}catch(e){if(e.code==='23505')throw error(409,'Cotización ya asociada');throw e}
}
