import { digest } from './businessAdmin.js';
export function machineScope(sql,token,workspace,write=false){
 return (strings,...values)=>{
  const signed=token&&typeof token==='object';
  const prefix=["WITH auth AS (SELECT c.id connection_id,c.partner_id,c.workspace_id,c.issued_by actor_id,p.display_name FROM bravo_erp_connections c JOIN bravo_business_members m ON m.id=c.issued_by AND m.partner_id=c.partner_id JOIN bravo_partners p ON p.id=c.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE "+(signed?"c.partner_id=":"c.token_hash="), " AND c.workspace_id=", "::uuid AND "+(signed?"c.paired_at IS NOT NULL AND c.paired_by_erp_user IS NOT NULL":"c.expires_at>now() AND c.paired_at IS NULL AND c.partner_id IN ('4d5f8b63-d49f-4a41-9e10-5a66ba211001','4d5f8b63-d49f-4a41-9e10-5a66ba211002')")+" AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL"+(write?" FOR UPDATE OF c FOR SHARE OF m,p,pp":"")+") "];
  const parts=[...prefix.slice(0,-1),prefix.at(-1)+strings[0],...strings.slice(1)];Object.defineProperty(parts,'raw',{value:parts.slice()});return sql(parts,signed?token.partnerId:digest(token),workspace,...values);
 };
}
