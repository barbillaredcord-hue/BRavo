import { PILOT_CONSENT, CUSTOMER_CONSENT, uuidPattern } from '../lib/quotePolicy.js';
import { normalizePhone, QUOTE_PHONE_CONSENT } from '../lib/contactPhone.js';
const byId=id=>document.getElementById(id);
const root=byId('catalog'),status=byId('status'),panel=byId('quotePanel'),form=byId('quoteForm');
const el=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text??'';if(cls)n.className=cls;return n};
const params=new URLSearchParams(location.search);
let selected=null,attempt=null,sending=false,accountAvailable=false;
const guestConsent='Autorizo a BRavo a registrar y compartir mi correo, teléfono y los detalles de esta solicitud exclusivamente con el proveedor seleccionado para responder y dar seguimiento a esta cotización.';
const accountConsent=guestConsent+' También autorizo vincular la solicitud a mi cuenta y registrar los mensajes de la conversación privada con el proveedor.';
function updateConsent(){byId('consentText').textContent=byId('quoteAccount').checked?accountConsent:guestConsent;byId('quoteConsent').checked=false}
byId('quoteAccount').addEventListener('change',updateConsent);
async function checkAccount(){
 try{const r=await fetch('/api/requests?customer=1&session=1',{cache:'no-store',credentials:'same-origin'});accountAvailable=r.ok;byId('accountOption').hidden=!accountAvailable;byId('accountHint').hidden=accountAvailable;if(accountAvailable&&params.get('account')==='1'){byId('quoteAccount').checked=true;updateConsent()}}catch{}
}
function showQuote(partner,service){
 if(sending||partner.profile_type!=='pilot'||!partner.quotes_enabled||!uuidPattern.test(service.id))return;
 selected={partner,service};attempt=null;form.reset();byId('quoteAccount').checked=accountAvailable&&params.get('account')==='1';updateConsent();byId('quoteStatus').textContent='';
 byId('quoteService').textContent=partner.display_name+' · '+service.title;
 panel.hidden=false;panel.scrollIntoView({behavior:'smooth',block:'start'});byId('quoteEmail').focus({preventScroll:true});
}
byId('quoteClose').addEventListener('click',()=>{if(sending)return;panel.hidden=true;selected=null;attempt=null;form.reset();byId('quoteStatus').textContent=''});
form.addEventListener('submit',async event=>{
 event.preventDefault();if(!selected||sending||!form.reportValidity())return;
 const accountQuote=accountAvailable&&byId('quoteAccount').checked;
 const phone=normalizePhone(byId('quotePhone').value);if(!phone){byId('quoteStatus').textContent='Ingresa un teléfono válido de 10 dígitos (México) o con código de país.';byId('quotePhone').focus();return}
 const body={contactPhone:phone,phoneConsentVersion:QUOTE_PHONE_CONSENT,accountQuote,serviceId:selected.service.id,contactEmail:byId('quoteEmail').value.trim(),goal:byId('quoteGoal').value.trim(),details:byId('quoteDetails').value.trim(),consent:byId('quoteConsent').checked,consentVersion:accountQuote?CUSTOMER_CONSENT:PILOT_CONSENT,website_check:byId('websiteCheck').value};
 const signature=JSON.stringify(body);
 if(!attempt||attempt.signature!==signature)attempt={signature,id:crypto.randomUUID()};
 body.clientRequestId=attempt.id;
 sending=true;const button=byId('quoteSubmit');button.disabled=true;button.textContent='Enviando…';byId('quoteClose').disabled=true;byId('quoteStatus').textContent='';
 try{
  const response=await fetch('/api/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
  const data=await response.json();
  if(!response.ok||!data.ok)throw new Error(data.error||'No se pudo enviar');
  form.reset();updateConsent();attempt=null;byId('quoteStatus').textContent='Solicitud recibida. Folio: '+data.requestId;if(accountQuote){const a=el('a',' Ver mis cotizaciones');a.href='/customer.html';byId('quoteStatus').append(a)}
 }catch(error){byId('quoteStatus').textContent=error.message||'No se pudo enviar. Intenta nuevamente.'}
 finally{sending=false;button.disabled=false;button.textContent='Enviar solicitud';byId('quoteClose').disabled=false}
});
async function load(){
 const id=params.get('id'),serviceId=params.get('service');
 const query=new URLSearchParams({catalog:'1'});
 if(id){query.set('id',id);byId('allProviders').hidden=false}
 try{
  const r=await fetch('/api/search?'+query,{cache:'no-store'});const data=await r.json();
  if(!r.ok||!data.ok)throw new Error(data.error||'No se pudo cargar el catálogo');
  const partners=Array.isArray(data.partners)?data.partners:[];
  status.textContent=partners.length?partners.length+(partners.length===1?' negocio publicado':' negocios publicados'):'Todavía no hay proveedores publicados.';
  for(const p of partners){
   const card=el('article','','card');
   card.append(el('span',p.profile_type==='pilot'?'Perfil piloto de BRavo':'Negocio autorizado','tag'));
   const title=el('h2',p.display_name);if(!id&&uuidPattern.test(p.id)){const link=el('a',p.display_name);link.href='/proveedores.html?'+new URLSearchParams({id:p.id});title.replaceChildren(link)}
   card.append(title,el('p',p.description||''));
   if(p.website_url){try{const u=new URL(p.website_url);if(u.protocol==='https:'){const a=el('a','Visitar sitio web ↗');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';card.append(a)}}catch{}}
   for(const service of p.services||[]){
    const item=el('section','','service');item.append(el('h3',service.title),el('p',service.description||service.category));
    if(p.profile_type==='pilot'&&p.quotes_enabled&&uuidPattern.test(service.id)){
     const button=el('button','Solicitar cotización','primary');button.type='button';button.addEventListener('click',()=>showQuote(p,service));item.append(button);
    }
    card.append(item);
   }
   root.append(card);
   if(id&&serviceId){const service=(p.services||[]).find(s=>s.id===serviceId);if(service)showQuote(p,service)}
  }
 }catch(error){status.textContent=error.message||'No se pudo cargar el catálogo'}
}
checkAccount();load();
