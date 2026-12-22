import { neon } from '@neondatabase/serverless';
import { authorizeAdmin } from '../../lib/adminAuth.js';
import { QUOTE_PHONE_CONSENT } from '../../lib/contactPhone.js';
const sql = neon(process.env.DATABASE_URL);

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if(!['GET','PATCH'].includes(req.method)){res.setHeader('Allow','GET, PATCH');return res.status(405).json({ok:false,error:'Method not allowed'});}
  try {
    const user = await authorizeAdmin(req);
    if (req.method === 'GET') {
      const table=await sql`SELECT to_regclass('public.bravo_requests') AS requests`;
      if(!table[0]?.requests)return res.status(200).json({ok:true,requests:[]});
      const rows = await sql`SELECT id, created_at, business, category, need, goal, details, contact, CASE WHEN r.phone_consent_version=${QUOTE_PHONE_CONSENT} AND r.phone_consented_at IS NOT NULL THEN r.contact_phone END AS contact_phone, status, to_jsonb(r)->>'consent_version' AS consent_version, to_jsonb(r)->>'consented_at' AS consented_at FROM bravo_requests r ORDER BY created_at DESC LIMIT 200`;
      return res.status(200).json({ ok: true, user: { email: user.email }, requests: rows });
    }
    if (req.method === 'PATCH') {
      const body = req.body || {};
      if (typeof body.id !== 'string' || !['Nueva','En proceso','Cerrada'].includes(body.status)) {
        return res.status(400).json({ ok: false, error: 'Invalid update' });
      }
      const rows = await sql`UPDATE bravo_requests SET status = ${body.status} WHERE id = ${body.id} RETURNING id, status`;
      if (!rows.length) return res.status(404).json({ ok: false, error: 'Request not found' });
      console.info('admin request status changed',{id:body.id,status:body.status});
      return res.status(200).json({ ok: true, request: rows[0] });
    }
    res.setHeader('Allow', 'GET, PATCH');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (error) {
    const status = [401,403,503].includes(error.status)?error.status:500;
    if(status===500)console.error('admin requests failed');
    return res.status(status).json({ok:false,error:status===403?'Forbidden':status===401?'Unauthorized':'No se pudo consultar solicitudes'});
  }
}
