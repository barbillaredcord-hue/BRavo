import { digest } from './businessAdmin.js';
export function machineScope(sql,token,workspace,write=false){
 return (strings,...values)=>{
  const prefix=["WITH auth AS (SELECT c.id connection_id,c.partner_id,c.workspace_id,c.issued_by actor_id,p.display_name FROM bravo_erp_connections c JOIN bravo_business_members m ON m.id=c.issued_by AND m.partner_id=c.partner_id JOIN bravo_partners p ON p.id=c.partner_id JOIN bravo_pilot_profiles pp ON pp.partner_id=p.id WHERE c.token_hash=", " AND c.workspace_id=", "::uuid AND c.expires_at>now() AND m.revoked_at IS NULL AND p.status='approved' AND pp.published_at IS NOT NULL"+(write?" FOR UPDATE OF c FOR SHARE OF m,p,pp":"")+") "];
  const parts=[...prefix.slice(0,-1),prefix.at(-1)+strings[0],...strings.slice(1)];Object.defineProperty(parts,'raw',{value:parts.slice()});return sql(parts,digest(token),workspace,...values);
 };
}
