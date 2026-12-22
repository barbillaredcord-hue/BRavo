import { verify } from 'node:crypto';
import { digest,error,validSecret,validUUID } from './businessAdmin.js';
export const PILOT_GIROS=Object.freeze({'4d5f8b63-d49f-4a41-9e10-5a66ba211001':'Vidriería','4d5f8b63-d49f-4a41-9e10-5a66ba211002':'Carpintería'});
export const privateWorkspace=()=>process.env.BRAVO_PRIVATE_ERP_WORKSPACE_ID||'0fa9e274-4612-41e8-b751-63a2c21fb84b';
export const allowedWorkspace=(partner,workspace)=>Object.hasOwn(PILOT_GIROS,partner)?workspace===privateWorkspace():workspace!==privateWorkspace();
export function verifyErpEnvelope(headers,body,env=process.env){
 const key=env.BRAVO_ERP_SIGNING_PUBLIC_KEY;
 if(!key)throw error(503,'ERP persistente todavía no configurado');
 const time=headers?.['x-bravo-erp-time'],sig=headers?.['x-bravo-erp-signature'];
 if(typeof time!=='string'||!/^\d{13}$/.test(time)||Math.abs(Date.now()-Number(time))>60000||typeof sig!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(sig)||!validUUID(body.erpActorId)||!validUUID(body.erpNonce)||!validUUID(body.workspaceId))throw error(401,'Firma del ERP no válida');
 let verified=false;
 try{verified=verify(null,Buffer.from('bravo-erp-v2\n'+time+'\n'+JSON.stringify(body)),key,Buffer.from(sig,'base64url'))}catch{}
 if(!verified)throw error(401,'Firma del ERP no válida');
 return {actorId:body.erpActorId,partnerId:body.partnerId};
}
export async function persistentConnections(sql,body){
 const [r]=await sql`SELECT COALESCE(json_agg(json_build_object('partner_id',c.partner_id,'workspace_id',c.workspace_id,'name',p.display_name,'paired_at',c.paired_at) ORDER BY p.display_name),'[]'::json) connections
 FROM bravo_erp_connections c JOIN bravo_partners p ON p.id=c.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id JOIN bravo_business_members m ON m.id=c.issued_by AND m.partner_id=c.partner_id
 WHERE c.workspace_id=${body.workspaceId}::uuid AND c.paired_at IS NOT NULL AND c.paired_by_erp_user IS NOT NULL AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL AND ((c.partner_id IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002') AND c.workspace_id=${privateWorkspace()}::uuid) OR (c.partner_id NOT IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002') AND c.workspace_id<>${privateWorkspace()}::uuid))`;
 const [mode]=await sql`SELECT EXISTS(SELECT 1 FROM bravo_erp_connections WHERE workspace_id=${body.workspaceId}::uuid AND partner_id NOT IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002')) external`;
 return {version:2,connections:r.connections,workspaceMode:body.workspaceId===privateWorkspace()?'private':mode.external?'quote-only':'unlinked'};
}
export async function pairErp(sql,body){
 if(!validSecret(body.pairingCode)||body.confirm!==true)throw error(400,'Confirma el código de vinculación');
 const [r]=await sql`WITH target AS (
 SELECT c.id,c.partner_id FROM bravo_erp_connections c JOIN bravo_partners p ON p.id=c.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id JOIN bravo_business_members m ON m.id=c.issued_by AND m.partner_id=c.partner_id
 WHERE c.workspace_id=${body.workspaceId}::uuid AND c.token_hash=${digest(body.pairingCode)} AND c.expires_at>now() AND c.paired_at IS NULL AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL
 AND ((c.partner_id IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002') AND c.workspace_id=${privateWorkspace()}::uuid) OR (c.partner_id NOT IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002') AND c.workspace_id<>${privateWorkspace()}::uuid)) FOR UPDATE OF c FOR SHARE OF m,p,pp
 ), changed AS (
 UPDATE bravo_erp_connections c SET paired_at=now(),paired_by_erp_user=${body.erpActorId}::uuid,token_hash=NULL,expires_at=NULL,updated_at=now() FROM target t WHERE c.id=t.id AND c.paired_at IS NULL AND c.token_hash=${digest(body.pairingCode)} RETURNING c.id,c.partner_id
 ), audit AS (INSERT INTO bravo_erp_pair_events(connection_id,event,erp_user_id) SELECT id,'paired',${body.erpActorId}::uuid FROM changed)
 SELECT (SELECT partner_id FROM changed) partner_id`;
 if(!r?.partner_id)throw error(401,'Código no válido, vencido, usado o de otro workspace');
 return {version:2,partnerId:r.partner_id,notice:'Conexión permanente activada',...await persistentConnections(sql,body)};
}
export async function disconnectErp(sql,body){
 if(body.confirm!==true||!validUUID(body.partnerId)||!allowedWorkspace(body.partnerId,body.workspaceId))throw error(400,'Confirma la empresa que deseas desvincular');
 const [r]=await sql`WITH changed AS (
 UPDATE bravo_erp_connections SET paired_at=NULL,paired_by_erp_user=NULL,token_hash=NULL,expires_at=NULL,updated_at=now() WHERE partner_id=${body.partnerId}::uuid AND workspace_id=${body.workspaceId}::uuid AND paired_at IS NOT NULL RETURNING id
 ), audit AS (INSERT INTO bravo_erp_pair_events(connection_id,event,erp_user_id) SELECT id,'erp_disconnected',${body.erpActorId}::uuid FROM changed)
 SELECT EXISTS(SELECT 1 FROM changed) saved`;
 if(!r?.saved)throw error(404,'Conexión no disponible');
 return {version:2,notice:'Conexión desvinculada',...await persistentConnections(sql,body)};
}

export async function reserveMutation(sql,body){
 if(['bridge-pair','bridge-disconnect','bridge-associate','bridge-publish','bridge-quote-import'].includes(body.action)){
  const r=await sql`INSERT INTO bravo_erp_signed_mutations(nonce) VALUES(${body.erpNonce}::uuid) ON CONFLICT DO NOTHING RETURNING nonce`;
  if(!r.length)throw error(409,'Solicitud ya utilizada. Actualiza e intenta nuevamente.');
 }
}
