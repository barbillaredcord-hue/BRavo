import { clean,error,validUUID,digest } from './businessAdmin.js';
import { CUSTOMER_CONSENT } from './quotePolicy.js';
// Only server chooses the role and session cookie. The caller never selects a tenant.
export async function conversation(sql,{side,hash,body}){
 if(!['customer','provider'].includes(side)||typeof body.id!=='string'||body.id.length>100)throw error(400,'Solicitud inválida');
 const send=body.action==='message-send',message=send?clean(body.message,1000,1):null;
 if(send&&(!message||!validUUID(body.clientMessageId)))throw error(400,'Completa un mensaje válido');
 const rows=await sql`WITH auth AS (
  SELECT c.id AS actor_id,c.id AS customer_id,NULL::uuid AS partner_id FROM bravo_customer_sessions cs JOIN bravo_customers c ON c.id=cs.customer_id
  WHERE ${side}='customer' AND cs.token_hash=${hash} AND cs.expires_at>now() AND cs.revoked_at IS NULL AND c.revoked_at IS NULL
  UNION ALL
  SELECT m.id,NULL::uuid,m.partner_id FROM bravo_business_sessions bs JOIN bravo_business_members m ON m.id=bs.member_id
  JOIN bravo_partners bp ON bp.id=m.partner_id JOIN bravo_pilot_profiles bpp ON bpp.partner_id=bp.id
  WHERE ${side}='provider' AND bs.token_hash=${hash} AND bs.expires_at>now() AND bs.revoked_at IS NULL AND m.revoked_at IS NULL AND bp.status='approved' AND bpp.published_at IS NOT NULL
 ), eligible AS (
  SELECT r.id,a.actor_id,(r.status<>'Cerrada' AND p.status='approved' AND pp.published_at IS NOT NULL) AS writable
  FROM bravo_requests r JOIN bravo_partners p ON p.id=r.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id
  JOIN auth a ON (a.customer_id=r.customer_id OR a.partner_id=r.partner_id)
  WHERE r.id=${body.id} AND r.customer_id IS NOT NULL AND r.consent_version=${CUSTOMER_CONSENT} AND r.consented_at IS NOT NULL
  FOR SHARE OF r,p,pp
 ), existing AS (
  SELECT m.id FROM bravo_request_messages m JOIN eligible e ON e.id=m.request_id
  WHERE ${send}::boolean AND m.sender_type=${side} AND m.sender_id=e.actor_id AND m.client_message_id=${send?body.clientMessageId:null}::uuid AND m.body=${message}
 ), actor_budget AS (
  INSERT INTO bravo_quote_limits(scope_key,bucket_start,used)
  SELECT 'msg-actor:'||${side}||':'||encode(sha256(convert_to(actor_id::text,'UTF8')),'hex'),date_trunc('hour',now()),1 FROM eligible
  WHERE ${send}::boolean AND writable AND NOT EXISTS(SELECT 1 FROM existing)
  ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1 WHERE bravo_quote_limits.used<40 RETURNING used
 ), thread_budget AS (
  INSERT INTO bravo_quote_limits(scope_key,bucket_start,used)
  SELECT 'msg-thread:'||${digest(body.id)},date_trunc('day',now(),'UTC'),1 FROM actor_budget
  ON CONFLICT(scope_key,bucket_start) DO UPDATE SET used=bravo_quote_limits.used+1 WHERE bravo_quote_limits.used<100 RETURNING used
 ), inserted AS (
  INSERT INTO bravo_request_messages(request_id,sender_type,sender_id,client_message_id,body)
  SELECT e.id,${side},e.actor_id,${send?body.clientMessageId:null}::uuid,${message} FROM eligible e CROSS JOIN thread_budget
  ON CONFLICT(request_id,sender_type,sender_id,client_message_id) DO NOTHING RETURNING id,sender_type,body,created_at
 ), messages AS (
  SELECT m.id,m.sender_type,m.body,m.created_at FROM bravo_request_messages m JOIN eligible e ON e.id=m.request_id
  UNION ALL SELECT id,sender_type,body,created_at FROM inserted
 )
 SELECT EXISTS(SELECT 1 FROM auth) AS authenticated,EXISTS(SELECT 1 FROM eligible) AS eligible,
 COALESCE((SELECT writable FROM eligible),false) AS writable,
 COALESCE((SELECT id FROM inserted),(SELECT id FROM existing)) AS sent_id,
 (SELECT COALESCE(json_agg(x ORDER BY x.created_at,x.id),'[]'::json) FROM (SELECT * FROM messages ORDER BY created_at DESC,id DESC LIMIT 100) x) AS messages`;
 const result=rows[0];
 if(!result?.authenticated)throw error(401,'Sesión no válida');
 if(!result.eligible)throw error(404,'Conversación no disponible');
 if(send&&!result.sent_id)throw error(result.writable?429:409,result.writable?'Límite de mensajes alcanzado. Intenta más tarde.':'La conversación está cerrada');
 return {messages:result.messages,writable:result.writable,sentId:result.sent_id};
}
