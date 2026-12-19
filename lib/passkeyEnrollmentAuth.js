import { authorizeAdmin } from './adminAuth.js';

// A backup credential may only be enrolled immediately after a successful
// passkey login. A bearer token / old activation code grants no access.
export async function authorizeEnrollment(req,sql,email){
 const admin=await authorizeAdmin(req,{recent:true,db:sql});
 if(admin.email!==email)throw new Error('FORBIDDEN');
 return admin.method;
}
