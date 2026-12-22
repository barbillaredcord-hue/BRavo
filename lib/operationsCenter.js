import { error } from './businessAdmin.js';
import { CUSTOMER_CONSENT } from './quotePolicy.js';

export const operationsActions=['operations-view','operations-read'];
async function requireSchema(sql){
 const [r]=await sql`SELECT to_regclass('public.bravo_notification_receipts') AS receipts,to_regclass('public.bravo_project_installations') AS installations,to_regclass('public.bravo_project_events') AS project_events,to_regclass('public.bravo_commercial_events') AS commercial_events`;
 if(!r?.receipts||!r.installations||!r.project_events||!r.commercial_events)throw error(503,'Centro operativo todavía no disponible');
}
// All source records are scoped before constructing notifications. Role and session are server-selected.
function operationsScope(sql,{side,hash},write){
 return (strings,...values)=>{
  const lockCustomer=write?' FOR SHARE OF s,c':'',lockProvider=write?' FOR SHARE OF s,m,p,pp':'';
  const prefix=[
   "WITH customer_auth AS (SELECT c.id actor_id,c.id customer_id,NULL::uuid partner_id,'customer'::text actor_type FROM bravo_customer_sessions s JOIN bravo_customers c ON c.id=s.customer_id WHERE ",
   "='customer' AND s.token_hash=", " AND s.expires_at>now() AND s.revoked_at IS NULL AND c.revoked_at IS NULL"+lockCustomer+"), provider_auth AS (SELECT m.id actor_id,NULL::uuid customer_id,m.partner_id,'provider'::text actor_type FROM bravo_business_sessions s JOIN bravo_business_members m ON m.id=s.member_id JOIN bravo_partners p ON p.id=m.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE ",
   "='provider' AND s.token_hash=", " AND s.expires_at>now() AND s.revoked_at IS NULL AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL"+lockProvider+"), auth AS (SELECT * FROM customer_auth UNION ALL SELECT * FROM provider_auth), owned AS (SELECT r.id,r.need,r.business,r.created_at,r.status,a.actor_type,a.actor_id,(p.status='approved' AND pp.published_at IS NOT NULL) active FROM bravo_requests r JOIN auth a ON (r.customer_id=a.customer_id OR r.partner_id=a.partner_id) JOIN bravo_partners p ON p.id=r.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE r.consent_version=",
   " AND r.consented_at IS NOT NULL AND r.customer_id IS NOT NULL), projects AS (SELECT p.id,p.request_id,p.stage,p.project_revision,p.delivery_confirmed_at,o.need,o.business,o.active,o.actor_type,GREATEST(p.updated_at,(SELECT max(v.created_at) FROM bravo_project_events v WHERE v.project_id=p.id)) last_activity FROM bravo_commercial_projects p JOIN owned o ON o.id=p.request_id JOIN bravo_commercial_quotes q ON q.id=p.quote_id AND q.request_id=p.request_id AND q.status='accepted'), tasks AS (SELECT v.id,v.project_id,p.request_id,p.need,p.business,p.actor_type,v.title,v.kind,v.status,v.scheduled_at FROM bravo_project_installations v JOIN projects p ON p.id=v.project_id WHERE p.active AND p.delivery_confirmed_at IS NULL AND v.status IN ('scheduled','in_progress')), feed AS (\n"+
   "SELECT 'request:'||o.id AS key,'request_received'::text AS kind,o.id AS request_id,o.need,o.business,o.created_at AS at,NULL::timestamptz AS scheduled_at,NULL::text AS detail,1 AS priority FROM owned o WHERE o.actor_type='provider' AND o.created_at>=now()-interval '90 days'\n"+
   "UNION ALL SELECT 'message:'||m.id,'message_received',o.id,o.need,o.business,m.created_at,NULL,NULL,1 FROM bravo_request_messages m JOIN owned o ON o.id=m.request_id WHERE m.sender_type<>o.actor_type AND m.created_at>=now()-interval '90 days'\n"+
   "UNION ALL SELECT 'commercial:'||v.id,v.event,o.id,o.need,o.business,v.created_at,NULL,v.stage,1 FROM bravo_commercial_events v JOIN bravo_commercial_quotes q ON q.id=v.quote_id JOIN owned o ON o.id=q.request_id WHERE v.actor_type<>o.actor_type AND v.created_at>=now()-interval '90 days'\n"+
   "UNION ALL SELECT 'project:'||v.id,v.event,p.request_id,p.need,p.business,v.created_at,NULL,NULL,1 FROM bravo_project_events v JOIN projects p ON p.id=v.project_id WHERE v.actor_type<>p.actor_type AND v.created_at>=now()-interval '90 days'\n"+
   "UNION ALL SELECT 'reminder:'||t.id||':soon','installation_soon',t.request_id,t.need,t.business,t.scheduled_at,t.scheduled_at,t.title,2 FROM tasks t WHERE t.status='scheduled' AND t.scheduled_at>now() AND t.scheduled_at<=now()+interval '24 hours'\n"+
   "UNION ALL SELECT 'reminder:'||t.id||':overdue','installation_overdue',t.request_id,t.need,t.business,t.scheduled_at,t.scheduled_at,t.title,3 FROM tasks t WHERE t.status='scheduled' AND t.scheduled_at<=now()\n"+
   "UNION ALL SELECT 'stale:'||p.id||':'||p.project_revision||':'||p.stage,'project_stale',p.request_id,p.need,p.business,p.last_activity,NULL,NULL,2 FROM projects p WHERE p.actor_type='provider' AND p.active AND p.stage<>'completed' AND p.last_activity<=now()-interval '7 days'\n"+
   "UNION ALL SELECT 'delivery:'||p.id,'delivery_pending',p.request_id,p.need,p.business,p.last_activity,NULL,NULL,2 FROM projects p WHERE p.actor_type='customer' AND p.active AND p.stage='completed' AND p.delivery_confirmed_at IS NULL AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.project_id=p.id)\n"+
   "), notifications AS (SELECT f.*,r.read_at FROM feed f CROSS JOIN auth a LEFT JOIN bravo_notification_receipts r ON r.actor_type=a.actor_type AND r.actor_id=a.actor_id AND r.notification_key=f.key), visible AS (SELECT * FROM notifications ORDER BY (read_at IS NULL) DESC,priority DESC,at DESC,key LIMIT 100) "
  ];
  const parts=[...prefix.slice(0,-1),prefix.at(-1)+strings[0],...strings.slice(1)];Object.defineProperty(parts,'raw',{value:parts.slice()});
  return sql(parts,side,hash,side,hash,CUSTOMER_CONSENT,...values);
 };
}
async function view(sql,scope){
 const [r]=await operationsScope(sql,scope,false)`
 SELECT EXISTS(SELECT 1 FROM auth) authenticated,
 (SELECT json_build_object('unread',count(*) FILTER(WHERE read_at IS NULL),'total',count(*)) FROM notifications) notification_stats,
 (SELECT json_build_object('active',count(*) FILTER(WHERE active AND stage<>'completed'),'awaiting_delivery',count(*) FILTER(WHERE active AND stage='completed' AND delivery_confirmed_at IS NULL),'confirmed',count(*) FILTER(WHERE delivery_confirmed_at IS NOT NULL),'stale',count(*) FILTER(WHERE active AND stage<>'completed' AND last_activity<=now()-interval '7 days')) FROM projects) project_stats,
 (SELECT json_build_object('upcoming',count(*) FILTER(WHERE status='scheduled' AND scheduled_at>now() AND scheduled_at<=now()+interval '24 hours'),'overdue',count(*) FILTER(WHERE status='scheduled' AND scheduled_at<=now()),'in_progress',count(*) FILTER(WHERE status='in_progress'),'total',count(*)) FROM tasks) task_stats,
 (SELECT COALESCE(json_agg(x ORDER BY (x.read_at IS NULL) DESC,x.priority DESC,x.at DESC,x.key),'[]'::json) FROM visible x) notifications,
 (SELECT COALESCE(json_agg(x ORDER BY x.scheduled_at,x.id),'[]'::json) FROM (SELECT id,project_id,request_id,need,business,title,kind,status,scheduled_at,(status='scheduled' AND scheduled_at<=now()) overdue FROM tasks ORDER BY scheduled_at,id LIMIT 50) x) agenda,
 (SELECT COALESCE(json_agg(x ORDER BY x.active DESC,(x.stage<>'completed') DESC,x.last_activity DESC,x.id),'[]'::json) FROM (SELECT id,request_id,need,business,stage,active,last_activity,delivery_confirmed_at,(active AND stage<>'completed' AND last_activity<=now()-interval '7 days') stale FROM projects ORDER BY active DESC,(stage<>'completed') DESC,last_activity DESC,id LIMIT 50) x) projects`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');
 return {operations:{notifications:r.notifications,notificationStats:r.notification_stats,projectStats:r.project_stats,taskStats:r.task_stats,agenda:r.agenda,projects:r.projects}};
}
async function mark(sql,scope,b){
 if(!Array.isArray(b.keys)||b.keys.length<1||b.keys.length>100||b.keys.some(k=>typeof k!=='string'||k.length<1||k.length>180||k.includes('\u0000'))||new Set(b.keys).size!==b.keys.length)throw error(400,'Notificaciones inválidas');
 const [r]=await operationsScope(sql,scope,true)`, requested AS (SELECT jsonb_array_elements_text(${JSON.stringify(b.keys)}::jsonb) AS key), authorized AS (
 SELECT r.key FROM requested r JOIN feed f ON f.key=r.key
 ), guard AS (
 SELECT a.actor_type,a.actor_id FROM auth a WHERE (SELECT count(*) FROM authorized)=(SELECT count(*) FROM requested)
 ), saved AS (
 INSERT INTO bravo_notification_receipts(actor_type,actor_id,notification_key)
 SELECT g.actor_type,g.actor_id,a.key FROM guard g CROSS JOIN authorized a ON CONFLICT DO NOTHING RETURNING notification_key
 )
 SELECT EXISTS(SELECT 1 FROM auth) authenticated,EXISTS(SELECT 1 FROM guard) accepted,(SELECT count(*) FROM saved) saved`;
 if(!r?.authenticated)throw error(401,'Sesión no válida');
 if(!r.accepted)throw error(404,'Una o más notificaciones ya no están disponibles');
 return {notice:'Lectura registrada',...await view(sql,scope)};
}
export async function operationsCenter(sql,{side,hash,body}){
 if(!['provider','customer'].includes(side)||!operationsActions.includes(body.action))throw error(400,'Operación inválida');
 await requireSchema(sql);
 const scope={side,hash};
 return body.action==='operations-view'?view(sql,scope):mark(sql,scope,body);
}
