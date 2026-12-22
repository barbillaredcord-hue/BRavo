import { clean,error,validUUID } from './businessAdmin.js';
import { scoped } from './commercialEngine.js';
import { priceQuote } from './commercialPricing.js';
import { CUSTOMER_CONSENT } from './quotePolicy.js';
import { allowedWorkspace,PILOT_GIROS } from './erpPersistent.js';
import { machineScope } from './erpMachineScope.js';

export const draftActions=['bridge-draft-view','bridge-request-share','bridge-draft-send'];
export const draftMachineActions=['bridge-quote-list','bridge-quote-import'];

async function ready(sql){
 const [r]=await sql`SELECT to_regclass('public.bravo_erp_quote_drafts') AS drafts`;
 if(!r?.drafts)throw error(503,'Importación de cotizaciones todavía no habilitada');
}
async function view(sql,scope){
 const [r]=await scoped(sql,scope,false)`, target AS (
 SELECT e.id,e.active,e.status,c.id connection_id FROM eligible e JOIN bravo_requests r ON r.id=e.id JOIN bravo_erp_connections c ON c.partner_id=r.partner_id
 ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM eligible) available,
 EXISTS(SELECT 1 FROM target) connected,
 EXISTS(SELECT 1 FROM target t WHERE t.active AND t.status<>'Cerrada' AND NOT EXISTS(SELECT 1 FROM bravo_commercial_quotes q WHERE q.request_id=t.id AND q.status IN ('sent','accepted')) AND (SELECT count(*) FROM bravo_commercial_quotes q WHERE q.request_id=t.id)<30) can_import,
 (SELECT json_build_object('shared',d.shared,'external_quote_id',d.external_quote_id,'source_folio',d.source_folio,'source_version',d.source_version,'items',d.items,'total_cents',d.total_cents,'terms',d.terms,'validity_days',d.validity_days,'imported_at',d.imported_at,'sent_quote_id',d.sent_quote_id) FROM target t JOIN bravo_erp_quote_drafts d ON d.request_id=t.id AND d.connection_id=t.connection_id) draft`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.available)throw error(404,'Solicitud no disponible');return {connected:r.connected,canImport:r.can_import,draft:r.draft};
}
async function share(sql,scope,b){
 if(b.confirm!==true||typeof b.enabled!=='boolean')throw error(400,'Confirma el acceso a la solicitud');
 const [r]=await scoped(sql,scope,true)`, target AS (
 SELECT e.id,e.actor_id,c.id connection_id,c.workspace_id FROM eligible e JOIN bravo_requests r ON r.id=e.id JOIN bravo_erp_connections c ON c.partner_id=r.partner_id
 WHERE e.active AND (NOT ${b.enabled}::boolean OR (e.status<>'Cerrada' AND NOT EXISTS(SELECT 1 FROM bravo_commercial_quotes q WHERE q.request_id=e.id AND q.status IN ('sent','accepted')) AND (SELECT count(*) FROM bravo_commercial_quotes q WHERE q.request_id=e.id)<30))
 ), changed AS (
 INSERT INTO bravo_erp_quote_drafts(request_id,connection_id,workspace_id,shared,shared_by)
 SELECT id,connection_id,workspace_id,${b.enabled},actor_id FROM target WHERE ${b.enabled} OR EXISTS(SELECT 1 FROM bravo_erp_quote_drafts d WHERE d.request_id=target.id)
 ON CONFLICT(request_id) DO UPDATE SET shared=EXCLUDED.shared,shared_by=EXCLUDED.shared_by,updated_at=now()
 WHERE bravo_erp_quote_drafts.connection_id=EXCLUDED.connection_id AND bravo_erp_quote_drafts.sent_quote_id IS NULL RETURNING request_id
 ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM changed) saved`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.saved)throw error(409,'Solicitud no disponible para cambiar acceso');
 return {notice:b.enabled?'Solicitud disponible para cotizar en BRTuNegocio':'Solicitud retirada de BRTuNegocio',...await view(sql,scope)};
}
async function send(sql,scope,b){
 if(b.confirm!==true||!validUUID(b.externalQuoteId)||!Number.isInteger(b.sourceVersion)||typeof b.importedAt!=='string'||!Number.isFinite(Date.parse(b.importedAt)))throw error(400,'Confirma la versión importada');
 const [r]=await scoped(sql,scope,true)`, target AS (
 SELECT d.*,e.actor_id FROM eligible e JOIN bravo_erp_quote_drafts d ON d.request_id=e.id JOIN bravo_erp_connections c ON c.id=d.connection_id JOIN bravo_requests r ON r.id=e.id AND r.partner_id=c.partner_id
 WHERE e.active AND d.shared AND d.external_quote_id=${b.externalQuoteId}::uuid AND d.source_version=${b.sourceVersion} AND d.imported_at=${b.importedAt}::timestamptz AND (d.sent_quote_id IS NOT NULL OR (e.status<>'Cerrada' AND NOT EXISTS(SELECT 1 FROM bravo_commercial_quotes q WHERE q.request_id=e.id AND q.status IN ('sent','accepted')) AND (SELECT count(*) FROM bravo_commercial_quotes q WHERE q.request_id=e.id)<30)) FOR UPDATE OF d
 ), inserted AS (
 INSERT INTO bravo_commercial_quotes(request_id,version,created_by,client_operation_id,items,total_cents,terms,validity_days,valid_until)
 SELECT request_id,COALESCE((SELECT max(version) FROM bravo_commercial_quotes q WHERE q.request_id=target.request_id),0)+1,actor_id,gen_random_uuid(),items,total_cents,terms,validity_days,now()+validity_days*interval '1 day' FROM target WHERE sent_quote_id IS NULL
 ON CONFLICT DO NOTHING RETURNING id,request_id
 ), marked AS (
 UPDATE bravo_erp_quote_drafts d SET sent_quote_id=i.id,sent_at=now(),updated_at=now() FROM inserted i WHERE d.request_id=i.request_id RETURNING d.request_id
 ), lead AS (
 UPDATE bravo_requests r SET status='En proceso' FROM inserted i WHERE r.id=i.request_id
 ), audit AS (
 INSERT INTO bravo_commercial_events(quote_id,event,actor_type,actor_id) SELECT i.id,'quote_sent','provider',t.actor_id FROM inserted i JOIN target t ON t.request_id=i.request_id
 ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM marked) OR EXISTS(SELECT 1 FROM target WHERE sent_quote_id IS NOT NULL) saved`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');if(!r.saved)throw error(409,'El borrador cambió o ya existe un presupuesto activo. Actualiza el expediente');
 return {notice:'Presupuesto ERP enviado al cliente',...await view(sql,scope)};
}
export async function providerDraft(sql,{side,hash,body}){
 if(side!=='provider')throw error(403,'Operación exclusiva del proveedor');
 if(typeof body.id!=='string'||!body.id||body.id.length>100)throw error(400,'Solicitud inválida');
 await ready(sql);const scope={side,hash,id:body.id};
 if(body.action==='bridge-request-share')return share(sql,scope,body);
 if(body.action==='bridge-draft-send')return send(sql,scope,body);
 return view(sql,scope);
}
export async function machineDraft(sql,token,b){
 await ready(sql);
 if(b.action==='bridge-quote-list'){
  const [r]=await machineScope(sql,token,b.workspaceId)`, shared AS (
   SELECT r.id request_id,r.need,d.external_quote_id,d.source_folio,d.source_version,d.total_cents,d.sent_quote_id FROM auth a JOIN bravo_erp_quote_drafts d ON d.connection_id=a.connection_id AND d.workspace_id=a.workspace_id JOIN bravo_requests r ON r.id=d.request_id AND r.partner_id=a.partner_id
   WHERE d.shared AND d.sent_quote_id IS NULL AND r.status<>'Cerrada' AND r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bravo_commercial_quotes q WHERE q.request_id=r.id AND q.status IN ('sent','accepted')) ORDER BY r.created_at DESC,r.id LIMIT 100
  ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,(SELECT json_build_object('partner_id',partner_id,'workspace_id',workspace_id,'name',display_name) FROM auth) connection,(SELECT COALESCE(json_agg(x),'[]'::json) FROM shared x) requests`;
  if(!r?.authenticated)throw error(401,'Código inválido, vencido o revocado');return {version:1,connection:r.connection,requests:r.requests};
 }
 if(!validUUID(b.partnerId)||!validUUID(b.externalQuoteId)||typeof b.requestId!=='string'||!b.requestId||b.requestId.length>100||!Number.isInteger(b.sourceVersion)||b.sourceVersion<1||b.sourceVersion>2147483647||!allowedWorkspace(b.partnerId,b.workspaceId)||(!Object.hasOwn(PILOT_GIROS,b.partnerId)?(typeof token!=='object'||typeof b.giro!=='string'||!b.giro||b.giro.length>80):b.giro!==PILOT_GIROS[b.partnerId])||b.confirm!==true)throw error(400,'Cotización, empresa o confirmación inválida');
 const folio=clean(b.sourceFolio,100,1),terms=clean(b.terms??'',1000),days=b.validityDays;
 const priced=priceQuote(b.items);if(!folio||terms===null||!Number.isInteger(days)||days<1||days>30||priced.total_cents!==b.totalCents)throw error(400,'Revisa el presupuesto importado');
 const [r]=await machineScope(sql,token,b.workspaceId,true)`, target AS (
 SELECT d.request_id,d.connection_id,d.workspace_id FROM auth a JOIN bravo_erp_quote_drafts d ON d.connection_id=a.connection_id AND d.workspace_id=a.workspace_id JOIN bravo_requests r ON r.id=d.request_id AND r.partner_id=a.partner_id
 WHERE a.partner_id=${b.partnerId}::uuid AND r.id=${b.requestId} AND d.shared AND d.sent_quote_id IS NULL AND r.status<>'Cerrada' AND r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bravo_commercial_quotes q WHERE q.request_id=r.id AND q.status IN ('sent','accepted')) AND (SELECT count(*) FROM bravo_commercial_quotes q WHERE q.request_id=r.id)<30
 AND NOT EXISTS(SELECT 1 FROM bravo_erp_project_links l WHERE l.workspace_id=a.workspace_id AND l.external_quote_id=${b.externalQuoteId}::uuid) FOR UPDATE OF r,d
 ), changed AS (
 UPDATE bravo_erp_quote_drafts d SET external_quote_id=${b.externalQuoteId}::uuid,source_version=${b.sourceVersion},source_folio=${folio},items=${JSON.stringify(priced.items)}::jsonb,total_cents=${priced.total_cents},terms=${terms},validity_days=${days},imported_at=date_trunc('milliseconds',now()),updated_at=now()
 FROM target t WHERE d.request_id=t.request_id AND (d.external_quote_id IS NULL OR (d.external_quote_id=${b.externalQuoteId}::uuid AND d.source_version<=${b.sourceVersion})) RETURNING d.request_id
 ) SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM changed) saved`;
 if(!r?.authenticated)throw error(401,'Código inválido, vencido o revocado');if(!r.saved)throw error(409,'Solicitud no compartida, cotización ya vinculada o versión anterior');
 return {version:1,notice:'Borrador importado. Revísalo y envíalo desde BRavo Business Center.'};
}
