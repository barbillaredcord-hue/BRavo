import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { authorizeAdmin } from '../lib/adminAuth.js';
import { authorizeEnrollment } from '../lib/passkeyEnrollmentAuth.js';
import { interpretNeed } from '../lib/companion.js';
import { createSearchHandler } from '../api/search.js';
import requests from '../api/requests.js';

process.env.BRAVO_ADMIN_EMAIL='Admin@example.test';
process.env.BRAVO_WEBAUTHN_ORIGIN='https://bravo.example.test';
const token='A'.repeat(43),origin=process.env.BRAVO_WEBAUTHN_ORIGIN;
const request=(method='GET',headers={})=>({method,headers});
const auth=(method='GET',more={})=>request(method,{cookie:'bravo_admin_session='+token,...more});
const reply=()=>({headers:{},code:0,setHeader(k,v){this.headers[k]=v;return this;},status(n){this.code=n;return this;},json(b){this.body=b;return this;}});
const noQuery=()=>{throw Error('Unexpected database access')};
const db=(strings,...values)=>{
 assert.match(strings.join('?'),/revoked_at IS NULL AND expires_at>now\(\)/);
 assert.equal(values[0],createHash('sha256').update(token).digest('hex'));
 return [{admin_email:'admin@example.test'}];
};
test('admin rejects old bearer tokens without checking database',async()=>{
 await assert.rejects(authorizeAdmin(request('GET',{authorization:'Bearer deprecated'}),{db:noQuery}),{status:401});
});
test('admin rejects malformed cookies',async()=>{
 await assert.rejects(authorizeAdmin(request('GET',{cookie:'bravo_admin_session=bad'}),{db:noQuery}),{status:401});
});
test('existing session authorizes read with a stored hashed token',async()=>{
 assert.deepEqual(await authorizeAdmin(auth(),{db}),{email:'admin@example.test',method:'passkey'});
});
test('mutation rejects missing and foreign origin',async()=>{
 for(const headers of [{},{origin:'https://other.example.test'}])await assert.rejects(authorizeAdmin(auth('PATCH',headers),{db:noQuery}),{status:403});
});
test('mutation accepts matching origin and active session',async()=>{
 assert.equal((await authorizeAdmin(auth('PATCH',{origin}),{db})).method,'passkey');
});
test('revoked, absent and mismatched admin sessions rejected',async()=>{
 for(const rows of [[],[{admin_email:'other@example.test'}]])await assert.rejects(authorizeAdmin(auth(),{db:()=>rows}),{status:401});
});
test('backup enrollment requires a recent server-side passkey session',async()=>{
 const fake=(strings,...values)=>{assert.match(strings.join('?'),/created_at>now\(\)-interval '5 minutes'/);assert.equal(values[1],true);return db(strings,...values)};
 assert.equal(await authorizeEnrollment(auth('POST',{origin}),fake,'admin@example.test'),'passkey');
 await assert.rejects(authorizeEnrollment(auth('POST',{origin}),()=>[],'admin@example.test'),{status:401});
 await assert.rejects(authorizeEnrollment(request('POST',{origin,authorization:'Bearer old-code'}),noQuery,'admin@example.test'),{status:401});
});
test('paused leads reject without input processing',()=>{
 const res=reply();requests({method:'POST',body:{contact:'private'}},res);assert.equal(res.code,403);assert.equal(res.headers['Cache-Control'],'no-store');
});
test('search validates methods and missing query without touching the database',async()=>{
 const run=createSearchHandler(noQuery);
 for(const [req,code] of [[{method:'POST'},405],[{method:'GET',query:{q:''}},400],[{method:'GET',query:{q:['x','y']}},400]]){const res=reply();await run(req,res);assert.equal(res.code,code);}
});
test('search uses read-only demo fallback when migrations are missing',async()=>{
 let count=0;const run=createSearchHandler(()=>async(strings)=>{count++;assert.match(strings.join(''),/^SELECT to_regclass/);return [{}]});
 const res=reply();await run({method:'GET',query:{q:'entrenar mma'}},res);
 assert.equal(res.code,200);assert.equal(count,2);assert.ok(res.body.results.length);assert.ok(res.body.results.every(x=>x.source==='demo'&&!x.verified));
});
test('search preserves existing enabled catalog rows without re-seeding',async()=>{
 const run=createSearchHandler(()=>async(strings)=>{const sql=strings.join('');assert.match(sql,/^SELECT/);if(sql.includes("to_regclass('public.bravo_listings')"))return [{listings:'bravo_listings'}];if(sql.includes('FROM bravo_listings')){assert.match(sql,/WHERE active=true/);return [{id:'custom',name:'Mi taller',category:'Construcción',type:'carpintería',reference:'Taller',reason:'carpintería',search_text:'carpinteria'}]}return [{}]});
 const res=reply();await run({method:'GET',query:{q:'carpintería'}},res);assert.equal(res.code,200);assert.deepEqual(res.body.results.map(x=>x.id),['custom']);
});
test('public catalog validates individual provider IDs',async()=>{
 const run=createSearchHandler(()=>noQuery);
 for(const id of ['bad',['one','two']]){const res=reply();await run({method:'GET',query:{catalog:'1',id}},res);assert.equal(res.code,400);}
});
test('catalog uses correct publication restrictions and returns 404 for missing provider',async()=>{
 const run=createSearchHandler(()=>async(strings,...values)=>{const sql=strings.join('?');if(sql.includes('to_regclass'))return [{p:1,s:1,d:1}];assert.match(sql,/p.status='approved'/);assert.match(sql,/s.active=true/);assert.match(sql,/d.verified_at IS NOT NULL/);assert.equal(values[0],'00000000-0000-0000-0000-000000000000');return []});
 const res=reply();await run({method:'GET',query:{catalog:'1',id:'00000000-0000-0000-0000-000000000000'}},res);assert.equal(res.code,404);
});
test('Companion supplier priority never duplicates itself as alternate',()=>{
 const need=interpretNeed('compras inventario administrar proveedor aluminio');assert.equal(need.category,'Proveedores');assert.ok(!need.alternateCategories.includes(need.category));
});
test('old public admin and unsafe dynamic inline event handlers removed',()=>{
 const publicPage=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const admin=readFileSync(new URL('../src/admin.js',import.meta.url),'utf8');
 assert.doesNotMatch(publicPage,/bravoAuth|adminGoogleLogin|adminContent/);
 assert.doesNotMatch(admin,/onclick=.*esc\(x.id\)/);
 assert.match(admin,/data-request-id/);
 assert.match(admin,/addEventListener\('click',choose\)/);
});
test('catalog never exposes a website on an unrelated unverified hostname',async()=>{
 const run=createSearchHandler(()=>async(strings)=>strings.join('').includes('to_regclass')?[{p:1,s:1,d:1}]:[
 {id:'1',website_url:'https://other.example.test',verified_hosts:['owner.example.test']},
 {id:'2',website_url:'https://owner.example.test/service',verified_hosts:['owner.example.test']},
 {id:'3',website_url:'http://owner.example.test',verified_hosts:['owner.example.test']}]);
 const res=reply();await run({method:'GET',query:{catalog:'1'}},res);
 assert.deepEqual(res.body.partners.map(p=>p.website_url),[null,'https://owner.example.test/service',null]);
 assert.ok(res.body.partners.every(p=>!('verified_hosts' in p)));
});
test('passkey options, verification and logout reject cross-origin POST before database access',async()=>{
 for(const filename of ['passkey-options','passkey-verify','passkey-logout']){
  const {default:handler}=await import('../api/admin/'+filename+'.js');
  const response=reply();await handler(request('POST',{origin:'https://other.example.test'}),response);
  assert.equal(response.code,403);assert.equal(response.headers['Cache-Control'],'no-store');
 }
});
test('partner API rejects mismatched editor methods and admin routes deny unauthenticated clients',async()=>{
 process.env.DATABASE_URL='postgresql://test:test@db.example.test/db';
 const {default:partners}=await import('../api/admin/partners.js');
 const {default:adminRequests}=await import('../api/admin/requests.js');
 for(const req of [{method:'PATCH',query:{editor:'1'},headers:{}},{method:'POST',query:{},headers:{}}]){const res=reply();await partners(req,res);assert.equal(res.code,405);}
 for(const handler of [partners,adminRequests]){const res=reply();await handler(request('GET'),res);assert.equal(res.code,401);assert.equal(res.headers['Cache-Control'],'no-store');}
 delete process.env.DATABASE_URL;
});
