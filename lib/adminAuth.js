import { neon } from '@neondatabase/serverless';
import { createHash } from 'node:crypto';
const unauthorized=(status=401)=>Object.assign(new Error(status===403?'Forbidden':'Unauthorized'),{status});

// An admin identity is established exclusively by the server-verified passkey
// session. Never accept the former Google JWT or an activation code here.
export async function authorizeAdmin(req,{recent=false,db}={}){
 const email=(process.env.BRAVO_ADMIN_EMAIL||'').trim().toLowerCase();
 if(!email)throw unauthorized(503);
 if(!['GET','HEAD','OPTIONS'].includes(String(req.method||'GET').toUpperCase())){
  const expected=process.env.BRAVO_WEBAUTHN_ORIGIN;
  if(!expected||req.headers.origin!==expected)throw unauthorized(403);
 }
 const cookie=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('bravo_admin_session='));
 const token=cookie?.slice('bravo_admin_session='.length)||'';
 if(!/^[a-zA-Z0-9_-]{43}$/.test(token))throw unauthorized();
 if(!db&&!process.env.DATABASE_URL)throw unauthorized(503);
 const sql=db||neon(process.env.DATABASE_URL);
 const hash=createHash('sha256').update(token).digest('hex');
 const rows=await sql`SELECT admin_email FROM bravo_admin_sessions
   WHERE token_hash=${hash} AND revoked_at IS NULL AND expires_at>now()
   AND (NOT ${recent}::boolean OR created_at>now()-interval '5 minutes') LIMIT 1`;
 if(!rows.length||String(rows[0].admin_email).toLowerCase()!==email)throw unauthorized();
 return {email,method:'passkey'};
}
