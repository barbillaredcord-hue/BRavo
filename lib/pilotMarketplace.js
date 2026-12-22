// Server-only pilot marketplace: no domains are marked verified by this path.
export { PILOT_CONSENT, uuidPattern } from './quotePolicy.js';

export async function pilotSchemaReady(sql) {
 const rows=await sql`SELECT to_regclass('public.bravo_pilot_profiles') AS profiles,
   to_regclass('public.bravo_quote_limits') AS limits,
   to_regclass('public.bravo_pilot_audit') AS audit,to_regclass('public.bravo_quote_config') AS config`;
 return Boolean(rows[0]?.profiles&&rows[0]?.limits&&rows[0]?.audit&&rows[0]?.config);
}

export async function listPilotServices(sql){
 return await sql`SELECT s.id::text AS service_id,p.id::text AS partner_id,p.display_name AS name,
  s.category,s.title AS type,'Perfil piloto de BRavo'::text AS reference,s.description AS reason,
  (p.display_name || ' ' || p.description || ' ' || s.title || ' ' || s.category || ' ' || s.description) AS search_text,
  pp.quotes_enabled
 FROM bravo_pilot_profiles pp JOIN bravo_partners p ON p.id=pp.partner_id
 JOIN bravo_partner_services s ON s.partner_id=p.id
 WHERE pp.published_at IS NOT NULL AND p.status='approved' AND s.active=true
 ORDER BY p.display_name,s.created_at,s.id`;
}

export async function listPilotCatalog(sql,id){
 return await sql`SELECT p.id,p.display_name,p.description,pp.quotes_enabled,
  (SELECT json_agg(json_build_object('id',s.id,'title',s.title,'description',s.description,'category',s.category) ORDER BY s.created_at,s.id)
   FROM bravo_partner_services s WHERE s.partner_id=p.id AND s.active=true) AS services
 FROM bravo_pilot_profiles pp JOIN bravo_partners p ON p.id=pp.partner_id
 WHERE pp.published_at IS NOT NULL AND p.status='approved' AND (${id}='' OR p.id::text=${id})
 AND EXISTS (SELECT 1 FROM bravo_partner_services s WHERE s.partner_id=p.id AND s.active=true)
 ORDER BY p.display_name`;
}

export async function listPilotAdmin(sql){
 return await sql`SELECT pp.partner_id,pp.slug,p.display_name,p.status,
 pp.published_at,pp.quotes_enabled,
 (SELECT count(*)::int FROM bravo_partner_services s WHERE s.partner_id=p.id) AS service_count
 FROM bravo_pilot_profiles pp JOIN bravo_partners p ON p.id=pp.partner_id ORDER BY p.display_name`;
}

// Atomically change publication, active services and durable audit entry.
// Only pre-registered pilot IDs can ever use this path.
export async function changePilotPublication(sql,{partnerId,publish,actor}){
 const rows=await sql`WITH target AS (
  SELECT pp.partner_id FROM bravo_pilot_profiles pp JOIN bravo_partners p ON p.id=pp.partner_id
  WHERE pp.partner_id=${partnerId}::uuid
  AND EXISTS(SELECT 1 FROM bravo_partner_services s WHERE s.partner_id=p.id)
  AND (CASE WHEN ${publish}::boolean THEN pp.published_at IS NULL ELSE pp.published_at IS NOT NULL END)
  FOR UPDATE OF pp,p
 ), changed AS (
  UPDATE bravo_partners SET status=CASE WHEN ${publish}::boolean THEN 'approved' ELSE 'suspended' END,
   updated_at=now() WHERE id IN (SELECT partner_id FROM target) RETURNING id
 ), services AS (
  UPDATE bravo_partner_services s SET active=${publish}::boolean AND COALESCE((to_jsonb(s)->>'provider_enabled')::boolean,true)
   WHERE partner_id IN (SELECT id FROM changed) RETURNING id
 ), profile AS (
  UPDATE bravo_pilot_profiles SET published_at=CASE WHEN ${publish}::boolean THEN now() ELSE NULL END,
   quotes_enabled=${publish}::boolean WHERE partner_id IN (SELECT id FROM changed) RETURNING partner_id
 ), audit AS (
  INSERT INTO bravo_pilot_audit(partner_id,event,actor)
  SELECT partner_id,CASE WHEN ${publish}::boolean THEN 'published' ELSE 'suspended' END,${actor} FROM profile RETURNING partner_id
 ) SELECT partner_id FROM audit`;
 return rows[0]||null;
}

// A manually reviewed draft can become eligible for the commercial center without publication.
export async function enrollCompany(sql,{partnerId}){
 const [r]=await sql`WITH target AS (
 SELECT p.id FROM bravo_partners p WHERE p.id=${partnerId}::uuid AND p.status='draft' AND EXISTS(SELECT 1 FROM bravo_partner_services s WHERE s.partner_id=p.id) FOR UPDATE OF p
 ), created AS (
 INSERT INTO bravo_pilot_profiles(partner_id,slug) SELECT id,'empresa-'||id::text FROM target ON CONFLICT DO NOTHING RETURNING partner_id
 ) SELECT partner_id FROM created`;
 return r||null;
}
