let rows=[],stateFilter='all',categoryFilter='all',query='',selectedId=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const msg=t=>{const e=document.getElementById('msg');if(e)e.textContent=t||''};
let authEpoch=0;
let authenticated=false;
function clearPrivate(){
 authenticated=false;authEpoch++;rows=[];selectedId=null;stateFilter='all';categoryFilter='all';query='';
 for(const id of ['requests','communityList','communityStatus','statsSummary','partnerEditorStatus','backupStatus','pilotStatus','pilotList'])document.getElementById(id)?.replaceChildren();
 document.getElementById('partnerDrafts')?.replaceChildren(new Option('Selecciona un borrador',''));
 for(const id of ['partnerForm','serviceForm'])document.getElementById(id)?.reset();
 document.getElementById('detail').textContent='Selecciona una solicitud para ver sus detalles.';
 document.getElementById('admin').classList.add('hidden');document.getElementById('login').classList.remove('hidden');
}
async function adminJson(url,options={}){
 const epoch=authEpoch;
 const response=await fetch(url,{...options,credentials:'same-origin',cache:'no-store'});
 const data=await response.json();
 if(epoch!==authEpoch)throw new Error('La sesión cambió.');
 if(response.status===401&&authenticated){clearPrivate();msg('Tu sesión terminó. Entra nuevamente con tu passkey.');}
 if(!response.ok)throw Object.assign(new Error(data.error||'No se pudo completar la operación.'),{status:response.status});
 return data;
}
async function load(){
 const d=await adminJson('/api/admin/requests');
 rows=d.requests||[];authenticated=true;
 login.classList.add('hidden');admin.classList.remove('hidden');populateCategories();render(stateFilter);
}
async function signOut(){
 await adminJson('/api/admin/passkey-logout',{method:'POST'});
 clearPrivate();msg('Sesión cerrada.');
}
async function updateStatus(id,status){
 await adminJson('/api/admin/requests',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,status})});
 await load();select(id);
}
function populateCategories(){const s=document.getElementById('categoryFilter');if(!s)return;const cats=[...new Set(rows.map(x=>x.category).filter(Boolean))];s.innerHTML='<option value="all">Todas las categorías</option>'+cats.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');s.value=categoryFilter}
function statusClass(s){return s==='Nueva'?'new':s==='En proceso'?'progress':'closed'}
function filtered(){return rows.filter(x=>(stateFilter==='all'||x.status===stateFilter)&&(categoryFilter==='all'||x.category===categoryFilter)&&(!query||[x.business,x.category,x.need,x.goal,x.details,x.contact,x.contact_phone].join(' ').toLowerCase().includes(query)))}
function render(filter='all'){stateFilter=filter;total.textContent=rows.length;newCount.textContent=rows.filter(x=>x.status==='Nueva').length;progressCount.textContent=rows.filter(x=>x.status==='En proceso').length;closedCount.textContent=rows.filter(x=>x.status==='Cerrada').length;const items=filtered();requests.innerHTML=items.length?items.map((x,i)=>`<div class="row ${selectedId===x.id?'selected':''}" data-request-id="${esc(x.id)}" role="button" tabindex="0"><b>${String(i+1).padStart(3,'0')}</b><b>${esc(x.business)}</b><span><i class="pill cat">${esc(x.category)}</i></span><span>${esc(x.goal||x.need)}</span><span><i class="pill ${statusClass(x.status)}">${esc(x.status)}</i></span><span>${new Date(x.created_at||x.createdAt).toLocaleDateString('es-MX')}</span></div>`).join(''):'<div class="empty">Todavía no hay solicitudes en BRavo.</div>';for(const row of requests.querySelectorAll('[data-request-id]')){const choose=()=>select(row.dataset.requestId);row.addEventListener('click',choose);row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose()}})}}
function select(id){const x=rows.find(r=>r.id===id);if(!x)return;selectedId=id;render(stateFilter);detail.innerHTML=`<h2>Detalle de la solicitud <span class="pill cat" style="float:right">#${esc(x.id)}</span></h2><dl><dt>Nombre</dt><dd>${esc(x.business)}</dd><dt>Correo</dt><dd>${esc(x.contact)}</dd><dt>Teléfono</dt><dd>${esc(x.contact_phone||'No registrado')}</dd><dt>Categoría</dt><dd><span class="pill cat">${esc(x.category)}</span></dd><dt>Fecha</dt><dd>${new Date(x.created_at||x.createdAt).toLocaleString('es-MX')}</dd></dl>${x.consent_version&&x.consented_at?'<p class="pill cat">Consentimiento de cotización registrado</p>':''}<h3>Necesidad</h3><div class="message"><b>${esc(x.goal)}</b><br><br>${esc(x.need)}${x.details?'<br><br>'+esc(x.details):''}</div><label><b>Estado</b></label><select id="detailStatus"><option ${x.status==='Nueva'?'selected':''}>Nueva</option><option ${x.status==='En proceso'?'selected':''}>En proceso</option><option ${x.status==='Cerrada'?'selected':''}>Cerrada</option></select><button class="primary save" id="saveRequest" style="margin-top:14px">Guardar cambios</button>`;document.getElementById("saveRequest").addEventListener("click",()=>updateStatus(x.id,document.getElementById("detailStatus").value).catch(e=>alert(e.message)));if(matchMedia("(max-width:1000px)").matches)detail.scrollIntoView({block:"nearest",behavior:"smooth"})}

const fromBase64url=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'=')),c=>c.charCodeAt(0));
const toBase64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function passkeyLogin(){
 if(!window.PublicKeyCredential||!navigator.credentials){msg('Este navegador no admite passkeys.');return}
 msg('Preparando acceso con passkey…');
 const r=await fetch('/api/admin/passkey-options',{method:'POST',credentials:'same-origin'});
 const data=await r.json();if(!r.ok)throw new Error(data.error||'No se pudo preparar Touch ID');
 const options=data.options;
 options.challenge=fromBase64url(options.challenge);
 options.allowCredentials=(options.allowCredentials||[]).map(x=>({...x,id:fromBase64url(x.id)}));
 const credential=await navigator.credentials.get({publicKey:options});
 if(!credential)throw new Error('No se seleccionó una passkey');
 const response={id:credential.id,rawId:toBase64url(credential.rawId),type:credential.type,response:{authenticatorData:toBase64url(credential.response.authenticatorData),clientDataJSON:toBase64url(credential.response.clientDataJSON),signature:toBase64url(credential.response.signature),userHandle:credential.response.userHandle?toBase64url(credential.response.userHandle):undefined},clientExtensionResults:credential.getClientExtensionResults()};
 const verify=await fetch('/api/admin/passkey-verify',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({response})});
 const result=await verify.json();if(!verify.ok)throw new Error(result.error||'Passkey no autorizada');
 await load();msg('');
}

async function enrollPasskey(){
 if(!window.PublicKeyCredential||!navigator.credentials)throw new Error('Este navegador no admite passkeys.');
 const headers={'Content-Type':'application/json'};
 const status=document.getElementById('backupStatus');status.textContent='Preparando registro seguro…';
 const data=await adminJson('/api/admin/passkey-register-options',{method:'POST',headers});
 const options=data.options;
 options.challenge=fromBase64url(options.challenge);
 options.user.id=fromBase64url(options.user.id);
 options.excludeCredentials=(options.excludeCredentials||[]).map(x=>({...x,id:fromBase64url(x.id)}));
 const credential=await navigator.credentials.create({publicKey:options});
 if(!credential)throw new Error('No se creó una passkey');
 const response={id:credential.id,rawId:toBase64url(credential.rawId),type:credential.type,
 response:{attestationObject:toBase64url(credential.response.attestationObject),clientDataJSON:toBase64url(credential.response.clientDataJSON),transports:credential.response.getTransports?.()||[]},
 clientExtensionResults:credential.getClientExtensionResults()};
 await adminJson('/api/admin/passkey-register-verify',{method:'POST',headers,body:JSON.stringify({response})});
 status.textContent='Credencial de respaldo registrada.';
}
window.adminEnrollPasskey=()=>enrollPasskey().catch(e=>{const status=document.getElementById('backupStatus');if(status)status.textContent=e.message+' Si tu sesión tiene más de cinco minutos, cierra sesión y vuelve a entrar.';});
const adminViews=['requests','stats','community','settings'];
window.adminView=async name=>{
 if(!adminViews.includes(name))return;
 for(const view of adminViews){
  document.getElementById(view+'View')?.classList.toggle('hidden',view!==name);
  const nav=document.getElementById('nav'+view[0].toUpperCase()+view.slice(1));
  nav?.classList.toggle('active',view===name);
 }
 const labels={requests:'Panel de solicitudes',stats:'Estadísticas',community:'Comunidad y proveedores',settings:'Configuración'};
 document.querySelector('.header h1').textContent=labels[name];
 if(name==='community')await window.adminRefreshCommunity();
 if(name==='stats'){
  const categories=[...new Set(rows.map(r=>r.category).filter(Boolean))];
  document.getElementById('statsSummary').textContent=rows.length+' solicitudes cargadas (máximo 200) · '+rows.filter(r=>r.status==='Nueva').length+' nuevas · '+categories.length+' categorías.';
 }
};
window.adminReviewPartner=async(id,status,name)=>{
 const verb=status==='approved'?'APROBAR':'RECHAZAR';
 if(!confirm(verb+' la solicitud de '+name+'? Esta decisión es interna y no publica el negocio.'))return;
 try{await adminJson('/api/admin/partners',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,status,confirmation:'REVISADO_MANUALMENTE'})});}catch(e){alert(e.message);return}
 await window.adminRefreshCommunity();
};
window.adminRefreshCommunity=async()=>{
 const status=document.getElementById('communityStatus');
 const list=document.getElementById('communityList');
 status.textContent='Consultando solicitudes…';list.replaceChildren();
 try{
  const data=await adminJson('/api/admin/partners');
  const items=data.applications||[];
  status.textContent=items.length+' solicitudes de proveedores (máximo 200).';
  if(!items.length){list.textContent='Todavía no hay solicitudes.';return}
  for(const item of items){
   const card=document.createElement('article');card.style.cssText='padding:15px 0;border-top:1px solid #dce5de';
   const title=document.createElement('strong');title.textContent=item.business_name||'Negocio sin nombre';card.append(title);
   for(const value of [item.service_description,item.contact_email,'Teléfono: '+(item.contact_phone||'No registrado'),item.website_url,'Estado: '+(item.status||'pending_review')]){
    if(!value)continue;
    const line=document.createElement('p');line.style.cssText='margin:5px 0;overflow-wrap:anywhere';line.textContent=value;card.append(line);
   }
   if(item.status==='pending_review'){
    const actions=document.createElement('div');actions.style.cssText='display:flex;gap:10px;margin-top:10px;flex-wrap:wrap';
    for(const [label,next] of [['Marcar revisado y aprobar','approved'],['Rechazar solicitud','rejected']]){
     const button=document.createElement('button');button.className='outline';button.textContent=label;
     button.addEventListener('click',()=>window.adminReviewPartner(item.id,next,item.business_name));actions.append(button);
    }
    card.append(actions);
   }
   list.append(card);
  }
 }catch(e){status.textContent=e.message||'Error al cargar proveedores'}
};

window.adminPasskeyLogin=()=>passkeyLogin().catch(e=>msg(e.message||'No se pudo iniciar con passkey'));

window.adminSignOut=()=>signOut().catch(e=>alert(e.message));window.adminRender=render;window.adminSelect=select;
window.adminSearch=v=>{query=v.toLowerCase().trim();render(stateFilter)};
window.adminCategory=v=>{categoryFilter=v;render(stateFilter)};
window.addEventListener('DOMContentLoaded',async()=>{
 msg('Comprobando sesión…');
 try{await load();msg('')}catch(e){msg(e.status===401||e.status===403?'Inicia con una passkey registrada.':e.message)}
});
function renderPilotProfiles(data){
 const root=document.getElementById('pilotList'),status=document.getElementById('pilotStatus');
 if(!root||!status)return;
 root.replaceChildren();status.textContent=data.pilotReady?'Perfiles gestionados por BRavo':'Migración piloto 005 pendiente. Las cotizaciones seguirán pausadas.';
 if(!data.pilotReady)return;
 for(const p of (data.partners||[]).filter(p=>p.status==='draft'&&!(data.pilots||[]).some(x=>x.partner_id===p.id)&&(data.services||[]).some(x=>x.partner_id===p.id))){
  const row=document.createElement('p');row.textContent=p.display_name+' · Borrador sin perfil';
  const enroll=document.createElement('button');enroll.type='button';enroll.className='outline';enroll.textContent='Registrar empresa BRavo';
  enroll.addEventListener('click',async()=>{if(!confirm('¿Registrar el perfil revisado de '+p.display_name+'? No se publicará ni se invitará a nadie.'))return;enroll.disabled=true;try{const r=await adminJson('/api/admin/partners?editor=1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'enroll_company',partnerId:p.id,confirmation:'CONFIRMO_EMPRESA_BRAVO'})});await refreshPartnerDrafts();status.textContent=r.notice}catch(e){status.textContent=e.message}finally{enroll.disabled=false}});
  row.append(' ',enroll);root.append(row);
 }
 for(const p of data.pilots||[]){
  const card=document.createElement('article');card.style.cssText='border:1px solid #dce5de;border-radius:14px;padding:16px;margin:12px 0';
  const title=document.createElement('h3');title.textContent=p.display_name;card.append(title);
  const info=document.createElement('p');info.textContent=p.published_at&&p.quotes_enabled?'Publicado · cotizaciones habilitadas':'No publicado · cotizaciones pausadas';card.append(info);
  const services=document.createElement('ul');
  for(const s of (data.services||[]).filter(s=>s.partner_id===p.partner_id)){
   const item=document.createElement('li');item.textContent=s.title+' — '+s.description;services.append(item);
  }
  card.append(services);
  const publish=!p.published_at;
  const button=document.createElement('button');button.type='button';button.className=publish?'primary':'outline';button.textContent=publish?'Publicar perfil y habilitar cotizaciones':'Suspender perfil y cotizaciones';
  button.addEventListener('click',async()=>{
   if(!confirm((publish?'Confirmo que soy responsable del negocio y autorizo publicar sus servicios y recibir cotizaciones: ':'Suspender la publicación y nuevas cotizaciones de: ')+p.display_name+'?'))return;
   button.disabled=true;
   try{const result=await adminJson('/api/admin/partners?editor=1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:publish?'publish_pilot':'suspend_pilot',partnerId:p.partner_id,confirmation:'CONFIRMO_PERFIL_PILOTO'})});await refreshPartnerDrafts();status.textContent=result.notice||'Guardado'}catch(e){status.textContent=e.message}finally{button.disabled=false}
  });
  card.append(button);
  renderBusinessAccess(card,p,data,status);root.append(card);
 }
}
async function refreshPartnerDrafts(){
 const select=document.getElementById('partnerDrafts'),status=document.getElementById('partnerEditorStatus');
 if(!select)return;
 try{
  const data=await adminJson('/api/admin/partners?editor=1');
  renderPilotProfiles(data);
  select.replaceChildren(new Option('Selecciona un borrador',''));
  for(const p of data.partners.filter(p=>p.status==='draft'))select.add(new Option(p.display_name,p.id));
  status.textContent=data.partners.length+' negocios registrados; '+data.services.length+' servicios.';
 }catch(e){status.textContent=e.message}
}
for(const [formId,action] of [['partnerForm','create_partner'],['serviceForm','create_service']]){
 const form=document.getElementById(formId);
 form?.addEventListener('submit',async event=>{
  event.preventDefault();
  const status=document.getElementById('partnerEditorStatus');
  const body=Object.fromEntries(new FormData(form));body.action=action;
  const button=form.querySelector('button[type=submit]');button.disabled=true;
  try{
   const data=await adminJson('/api/admin/partners?editor=1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   form.reset();await refreshPartnerDrafts();status.textContent=data.notice||'Guardado';
  }catch(e){status.textContent=e.message}finally{button.disabled=false}
 });
}
const oldAdminView=window.adminView;
window.adminView=async name=>{await oldAdminView(name);if(name==='community')await refreshPartnerDrafts()};

function renderBusinessAccess(card,p,data,status){
 const area=document.createElement('section');area.style.cssText='border-top:1px solid #dce5de;margin-top:16px;padding-top:12px';
 const title=document.createElement('h4');title.textContent='Accesos Business Center';area.append(title);card.append(area);
 if(!data.accessReady){area.append(document.createTextNode('Migración 006 pendiente.'));return}
 const action=async(body,button)=>{
  button.disabled=true;
  try{
   const result=await adminJson('/api/admin/partners?editor=1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,partnerId:p.partner_id,confirmation:'CONFIRMO_ACCESO_PROVEEDOR'})});
   await refreshPartnerDrafts();
   if(result.token){
    // Display the one-time code only in the current authenticated UI (never in URLs or storage).
    const target=[...document.querySelectorAll('[data-access-partner]')].find(x=>x.dataset.accessPartner===p.partner_id);
    if(!target||!authenticated)return;
    const notice=document.createElement('p');notice.textContent='Invitación creada para '+result.invite.label+'. Expira en 30 minutos. Entrégala únicamente a la persona autorizada.';
    const code=document.createElement('input');code.readOnly=true;code.value=result.token;code.setAttribute('aria-label','Código de invitación de un solo uso');code.style.width='100%';
    const copy=document.createElement('button');copy.type='button';copy.className='outline';copy.textContent='Copiar código';copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(code.value);copy.textContent='Código copiado'}catch{code.select();copy.textContent='Selecciona y copia el código'}});
    const hide=document.createElement('button');hide.type='button';hide.className='outline';hide.textContent='Ocultar código';hide.addEventListener('click',()=>{code.value='';notice.remove();code.remove();copy.remove();hide.remove()});
    target.append(notice,code,copy,hide);
   }else status.textContent=result.notice||'Acceso actualizado';
  }catch(e){status.textContent=e.message+' Para cambiar accesos, inicia sesión de nuevo con tu passkey si han pasado más de cinco minutos.'}
  finally{button.disabled=false}
 };
 area.dataset.accessPartner=p.partner_id;
 const add=document.createElement('button');add.type='button';add.className='primary';add.textContent='Crear invitación privada';add.disabled=p.status!=='approved'||!p.published_at;
 add.addEventListener('click',()=>{const label=prompt('Nombre de la persona autorizada para '+p.display_name);if(!label||label.trim().length<2)return;if(!confirm('¿Autorizar acceso a las nuevas cotizaciones de '+p.display_name+' para '+label+'?'))return;action({action:'business_invite',label},add)});area.append(add);
 for(const m of (data.access?.members||[]).filter(m=>m.partner_id===p.partner_id&&!m.revoked_at)){
  const row=document.createElement('p');row.textContent=m.label+' · Passkey registrada ';const revoke=document.createElement('button');revoke.className='outline';revoke.textContent='Revocar acceso';revoke.addEventListener('click',()=>{if(confirm('Revocar acceso y sesiones de '+m.label+'?'))action({action:'business_revoke',id:m.id},revoke)});row.append(revoke);area.append(row)
 }
 for(const i of (data.access?.invites||[]).filter(i=>i.partner_id===p.partner_id)){
  const row=document.createElement('p');row.textContent=i.label+' · Invitación pendiente ';const revoke=document.createElement('button');revoke.className='outline';revoke.textContent='Cancelar';revoke.addEventListener('click',()=>{if(confirm('Cancelar invitación para '+i.label+'?'))action({action:'business_cancel_invite',id:i.id},revoke)});row.append(revoke);area.append(row)
 }
}
