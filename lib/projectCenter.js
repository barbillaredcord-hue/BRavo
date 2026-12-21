import { createHash } from 'node:crypto';
import { clean,error,validUUID } from './businessAdmin.js';
import { scoped,requireCommercialSchema } from './commercialEngine.js';

export const projectActions=['project-view','project-evidence-add','project-evidence-get','project-installation-create','project-installation-update','project-delivery-review'];
export const MAX_EVIDENCE_BYTES=524288;
export const projectBodyLimit=b=>b?.action==='project-evidence-add'?710000:32768;
const digest=v=>createHash('sha256').update(v).digest('hex');
const note=(v,max=500)=>{const n=clean(v??'',max);if(n===null||n.includes('\u0000'))throw error(400,'Texto inválido');return n};
const mimeExt={'image/jpeg':/\.jpe?g$/i,'image/png':/\.png$/i,'application/pdf':/\.pdf$/i};
function evidence(b){
 const {mime,category,content}=b;
 const filename=note(b.filename,120),description=note(b.description);
 if(!Object.hasOwn(mimeExt,mime)||!mimeExt[mime].test(filename)||/[\\/:\x00-\x1f\x7f]/.test(filename)||!['progress','document','plan','delivery'].includes(category))throw error(400,'Archivo o categoría inválidos');
 if(typeof content!=='string'||content.length>Math.ceil(MAX_EVIDENCE_BYTES/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(content))throw error(400,'Archivo inválido o mayor a 512 KiB');
 const bytes=Buffer.from(content,'base64');
 if(!bytes.length||bytes.length>MAX_EVIDENCE_BYTES||bytes.toString('base64')!==content)throw error(400,'Archivo inválido o mayor a 512 KiB');
 const signature=mime==='image/jpeg'?bytes.length>=5&&bytes.subarray(0,3).equals(Buffer.from([255,216,255]))&&bytes.subarray(-2).equals(Buffer.from([255,217])):mime==='image/png'?bytes.length>=20&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.length>=8&&bytes.subarray(0,5).toString()==='%PDF-';
 if(!signature)throw error(400,'El contenido no coincide con el tipo admitido');
 return {filename,mime,category,description,content,size:bytes.length,sha:digest(bytes)};
}
async function requireSchema(sql){
 await requireCommercialSchema(sql);
 const [r]=await sql`SELECT to_regclass('public.bravo_project_evidence') AS evidence,to_regclass('public.bravo_project_installations') AS installations,to_regclass('public.bravo_project_delivery_reviews') AS reviews,to_regclass('public.bravo_project_events') AS events`;
 if(!r?.evidence||!r?.installations||!r?.reviews||!r?.events)throw error(503,'Project Center todavía no está habilitado');
}
function projectScope(sql,scope,write){
 return (strings,...values)=>{
  const prefix=', project AS (SELECT p.id,p.stage,p.project_revision,p.delivery_confirmed_at,e.active,e.actor_id FROM bravo_commercial_projects p JOIN eligible e ON e.id=p.request_id JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=p.request_id AND q.status=\'accepted\') ';
  const parts=[prefix+strings[0],...strings.slice(1)];Object.defineProperty(parts,'raw',{value:parts.slice()});
  return scoped(sql,scope,write)(parts,...values);
 };
}
function authorized(r){
 if(!r?.authenticated)throw error(401,'Sesión no válida');
 if(!r.available)throw error(404,'Proyecto no disponible');
 return r;
}
async function view(sql,scope){
 const [r]=await projectScope(sql,scope,false)`
 SELECT EXISTS(SELECT 1 FROM auth) AS authenticated,EXISTS(SELECT 1 FROM project) AS available,
 (SELECT json_build_object('id',id,'stage',stage,'active',active,'delivery_confirmed_at',delivery_confirmed_at) FROM project) AS project,
 (SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC,x.id),'[]'::json) FROM (
  SELECT v.id,v.filename,v.mime,v.category,v.description,v.byte_size,v.sha256,v.created_at FROM bravo_project_evidence v JOIN project p ON p.id=v.project_id
 ) x) AS evidence,
 (SELECT COALESCE(json_agg(x ORDER BY x.scheduled_at,x.id),'[]'::json) FROM (
  SELECT v.id,v.kind,v.title,v.note,v.scheduled_at,v.status,v.created_at,v.updated_at FROM bravo_project_installations v JOIN project p ON p.id=v.project_id
 ) x) AS installations,
 (SELECT COALESCE(json_agg(x ORDER BY x.slot DESC),'[]'::json) FROM (
  SELECT v.id,v.slot,v.decision,v.note,v.created_at FROM bravo_project_delivery_reviews v JOIN project p ON p.id=v.project_id
 ) x) AS reviews,
 (SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC,x.id),'[]'::json) FROM (
  SELECT v.event,v.actor_type,v.entity_id,v.note,v.created_at,v.id FROM bravo_project_events v JOIN project p ON p.id=v.project_id ORDER BY v.created_at DESC,v.id LIMIT 150
 ) x) AS timeline`;
 authorized(r);
 return {projectCenter:{...r.project,evidence:r.evidence,installations:r.installations,reviews:r.reviews,timeline:r.timeline}};
}
async function download(sql,scope,b){
 if(!validUUID(b.evidenceId))throw error(400,'Archivo inválido');
 const [r]=await projectScope(sql,scope,false)`
 SELECT EXISTS(SELECT 1 FROM auth) AS authenticated,EXISTS(SELECT 1 FROM project) AS available,
 (SELECT json_build_object('filename',v.filename,'mime',v.mime,'byte_size',v.byte_size,'sha256',v.sha256,'content',encode(v.content,'base64'))
  FROM bravo_project_evidence v JOIN project p ON p.id=v.project_id WHERE v.id=${b.evidenceId}::uuid) AS file`;
 authorized(r);if(!r.file)throw error(404,'Archivo no disponible');return {file:r.file};
}
async function mutate(sql,scope,b){
 const {side}=scope,{action}=b;
 if((action==='project-delivery-review')!==(side==='customer'))throw error(403,'Operación no autorizada');
 if(!validUUID(b.clientOperationId))throw error(400,'Identificador de operación inválido');
 const empty={filename:'',mime:'',category:'',description:'',content:'',size:0,sha:''};
 let file=empty,kind='',title='',details='',when=null,target=null,status='',decision='';
 if(action==='project-evidence-add')file=evidence(b);
 else if(action==='project-installation-create'){
  kind=b.kind;title=note(b.title,120);details=note(b.note);
  if(!['installation','work'].includes(kind)||!title||typeof b.scheduledAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(b.scheduledAt))throw error(400,'Trabajo o fecha inválidos');
  const d=new Date(b.scheduledAt);if(!Number.isFinite(+d)||d.toISOString()!==b.scheduledAt||+d<Date.now()-5*60000||+d>Date.now()+2*366*86400000)throw error(400,'Programa una fecha futura dentro de los próximos dos años');when=d.toISOString();
 }else if(action==='project-installation-update'){
  target=b.installationId;status=b.status;details=note(b.note);
  if(!validUUID(target)||!['in_progress','completed','cancelled'].includes(status)||status==='cancelled'&&!details)throw error(400,'Estado inválido o falta motivo de cancelación');
 }else{
  decision=b.decision;details=note(b.note);
  if(!['observed','accepted'].includes(decision)||b.confirm!==true||decision==='observed'&&!details)throw error(400,'Confirma tu decisión e incluye las observaciones');
 }
 const fingerprint=digest(JSON.stringify({action,file:{...file,content:undefined},kind,title,details,when,target,status,decision}));
 const [r]=await projectScope(sql,scope,true)`, prior AS (
  SELECT v.id FROM bravo_project_events v JOIN project p ON p.id=v.project_id WHERE v.client_operation_id=${b.clientOperationId}::uuid AND v.actor_id=p.actor_id AND v.actor_type=${side} AND v.fingerprint=${fingerprint}
 ), candidate AS (
  SELECT p.*,
   (SELECT min(n) FROM generate_series(1,8) n WHERE NOT EXISTS(SELECT 1 FROM bravo_project_evidence v WHERE v.project_id=p.id AND v.slot=n)) AS evidence_slot,
   (SELECT min(n) FROM generate_series(1,30) n WHERE NOT EXISTS(SELECT 1 FROM bravo_project_installations v WHERE v.project_id=p.id AND v.slot=n)) AS installation_slot,
   (SELECT min(n) FROM generate_series(1,11) n WHERE NOT EXISTS(SELECT 1 FROM bravo_project_delivery_reviews v WHERE v.project_id=p.id AND v.slot=n)) AS review_slot
  FROM project p WHERE p.active AND p.delivery_confirmed_at IS NULL AND NOT EXISTS(SELECT 1 FROM bravo_project_events v WHERE v.project_id=p.id AND v.client_operation_id=${b.clientOperationId}::uuid)
 ), gate AS (
  UPDATE bravo_commercial_projects p SET project_revision=p.project_revision+1,
   delivery_confirmed_at=CASE WHEN ${decision}='accepted' THEN now() ELSE p.delivery_confirmed_at END
  FROM candidate c WHERE p.id=c.id AND p.project_revision=c.project_revision AND p.stage=c.stage AND p.delivery_confirmed_at IS NULL
   AND ((${action}='project-evidence-add' AND c.evidence_slot IS NOT NULL)
   OR (${action}='project-installation-create' AND c.stage<>'completed' AND c.installation_slot IS NOT NULL)
   OR (${action}='project-installation-update' AND EXISTS(SELECT 1 FROM bravo_project_installations v WHERE v.project_id=c.id AND v.id=${target}::uuid AND ((v.status='scheduled' AND ${status} IN ('in_progress','cancelled')) OR (v.status='in_progress' AND ${status} IN ('completed','cancelled')))))
   OR (${action}='project-delivery-review' AND c.stage='completed' AND c.review_slot IS NOT NULL AND (${decision}='accepted' OR c.review_slot<=10)
     AND (${decision}<>'accepted' OR NOT EXISTS(SELECT 1 FROM bravo_project_installations v WHERE v.project_id=c.id AND v.status IN ('scheduled','in_progress')))))
  RETURNING p.id,c.actor_id,c.evidence_slot,c.installation_slot,c.review_slot
 ), added AS (
  INSERT INTO bravo_project_evidence(project_id,slot,created_by,filename,mime,category,description,byte_size,sha256,content)
  SELECT id,evidence_slot,actor_id,${file.filename},${file.mime},${file.category},${file.description},${file.size}::int,${file.sha},decode(${file.content},'base64') FROM gate WHERE ${action}='project-evidence-add' RETURNING id,project_id
 ), scheduled AS (
  INSERT INTO bravo_project_installations(project_id,slot,created_by,kind,title,note,scheduled_at)
  SELECT id,installation_slot,actor_id,${kind},${title},${details},${when}::timestamptz FROM gate WHERE ${action}='project-installation-create' RETURNING id,project_id
 ), updated AS (
  UPDATE bravo_project_installations v SET status=${status},updated_at=now() FROM gate g WHERE ${action}='project-installation-update' AND v.project_id=g.id AND v.id=${target}::uuid RETURNING v.id,v.project_id,v.status
 ), reviewed AS (
  INSERT INTO bravo_project_delivery_reviews(project_id,slot,customer_id,decision,note)
  SELECT id,review_slot,actor_id,${decision},${details} FROM gate WHERE ${action}='project-delivery-review' RETURNING id,project_id,decision
 ), event_data AS (
  SELECT id,project_id,'evidence_added'::text AS event FROM added
  UNION ALL SELECT id,project_id,'installation_scheduled' FROM scheduled
  UNION ALL SELECT id,project_id,CASE status WHEN 'in_progress' THEN 'installation_started' ELSE 'installation_'||status END FROM updated
  UNION ALL SELECT id,project_id,'delivery_'||decision FROM reviewed
 ), audit AS (
  INSERT INTO bravo_project_events(project_id,actor_type,actor_id,client_operation_id,fingerprint,event,entity_id,note)
  SELECT v.project_id,${side},g.actor_id,${b.clientOperationId}::uuid,${fingerprint},v.event,v.id,${details} FROM event_data v JOIN gate g ON g.id=v.project_id RETURNING id
 )
 SELECT EXISTS(SELECT 1 FROM auth) AS authenticated,EXISTS(SELECT 1 FROM project) AS available,
 COALESCE((SELECT id FROM audit),(SELECT id FROM prior)) AS result`;
 authorized(r);if(!r.result)throw error(409,'Operación no disponible: revisa el estado, la agenda, la confirmación o el límite del expediente');
 return {notice:'Expediente actualizado',...await view(sql,scope)};
}
export async function projectCenter(sql,{side,hash,body}){
 if(!['provider','customer'].includes(side)||typeof body.id!=='string'||!body.id||body.id.length>100||!projectActions.includes(body.action))throw error(400,'Expediente inválido');
 await requireSchema(sql);
 const scope={side,hash,id:body.id};
 if(body.action==='project-view')return view(sql,scope);
 if(body.action==='project-evidence-get')return download(sql,scope,body);
 return mutate(sql,scope,body);
}
