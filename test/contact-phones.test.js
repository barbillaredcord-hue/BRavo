import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { normalizePhone, PARTNER_PHONE_CONSENT } from '../lib/contactPhone.js';
import { createPartnerApplicationHandler } from '../api/partners/apply.js';
const origin='https://bravo.example.test';
process.env.BRAVO_WEBAUTHN_ORIGIN=origin;
const migration=n=>readFileSync(new URL('../db/migrations/'+n,import.meta.url),'utf8');
const res=()=>({setHeader(){},status(n){this.code=n;return this},json(body){this.body=body;return this}});
test('phone syntax and normalization (not identity verification)',()=>{
 for(const [input,want] of [['81 1234-5678','+528112345678'],['+52 (81) 1234-5678','+528112345678'],['+1 202 555 0101','+12025550101']])assert.equal(normalizePhone(input),want);
 for(const x of [null,123,{},'', '123456789','+52123456','+0012345678','+1234567890123456','81 1234-5678 ext 1','tel:+528112345678','<b>8112345678</b>'])assert.equal(normalizePhone(x),null);
});
test('provider application: migration preserves legacy and stores private consented number',async()=>{
 const db=new PGlite();
 try{
  for(const n of ['003_bravo_partners.sql','005_bravo_pilot_marketplace.sql'])await db.exec(migration(n));
  await db.exec("INSERT INTO bravo_requests(id,business,category,need,goal,contact) VALUES('legacy','Old','Old','Old','Old quote','legacy@example.test')");
  await db.exec(migration('012_bravo_contact_phones.sql'));
  await db.exec("INSERT INTO bravo_partner_applications(business_name,contact_email,service_description) VALUES('Old business','legacy@example.test','Old application')");
  await db.exec(migration('012_bravo_contact_phones.sql'));
  const sql=async(strings,...vals)=>(await db.query(strings.reduce((s,p,i)=>s+p+(i<vals.length?'$'+(i+1):''),''),vals)).rows;
  const api=createPartnerApplicationHandler(()=>sql);
  const valid={businessName:'Test workshop',contactEmail:'business@example.test',contactPhone:'81 1234 5678',service:'Carpintería de prueba',privacyAccepted:'on',phoneConsentVersion:PARTNER_PHONE_CONSENT};
  const post=async(body,headers={origin,'content-type':'application/json'})=>{const r=res();await api({method:'POST',headers,body},r);return r};
  for(const override of [{contactPhone:undefined},{contactPhone:'<script>'},{privacyAccepted:false},{phoneConsentVersion:undefined}])assert.equal((await post({...valid,...override})).code,400);
  assert.equal((await post(valid,{origin:'https://other.example.test','content-type':'application/json'})).code,403);
  const saved=await post(valid);assert.equal(saved.code,202);assert.ok(!JSON.stringify(saved.body).includes('8112345678'));
  const rows=await sql`SELECT contact_phone,phone_consent_version,phone_consented_at,status FROM bravo_partner_applications ORDER BY created_at`;
  assert.equal(rows[0].contact_phone,null);assert.equal(rows[1].contact_phone,'+528112345678');assert.equal(rows[1].phone_consent_version,PARTNER_PHONE_CONSENT);assert.ok(rows[1].phone_consented_at);assert.equal(rows[1].status,'pending_review');
  assert.equal((await sql`SELECT contact_phone FROM bravo_requests WHERE id='legacy'`)[0].contact_phone,null);
  await assert.rejects(sql`UPDATE bravo_partner_applications SET contact_phone='+528112345678' WHERE contact_email='legacy@example.test'`);
 }finally{await db.close()}
});
