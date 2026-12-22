import { bridgeConnectionWidget } from './erpBridge.js';
import { operationsWidget } from './operations.js';
import { commercialWidget } from './commercial.js';
import './commercial.css';
import { threadWidget } from './thread.js';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const b64=v=>btoa(String.fromCharCode(...new Uint8Array(v))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=v=>Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(v.length/4)*4,'=')),c=>c.charCodeAt(0));
let model=null,epoch=0,busy=false;
function status(id,s,err=false){$(id).textContent=s||'';$(id).classList.toggle('error',err)}
function clear(){epoch++;model=null;$('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;for(const id of ['stats','operations','erpBridge','leads','serviceList','businessName','memberLabel','message'])$(id).replaceChildren();$('description').value='';$('publicProfile').href='/proveedores.html';$('filter').value='';$('invite').value=''}
async function api(body){
 const generation=epoch;
 const response=await fetch('/api/business',{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});
 const data=await response.json();
 if(generation!==epoch)throw Error('La sesión cambió');
 if(!response.ok){if(response.status===401&&model){clear();status('loginStatus','La sesión ya no está disponible. Entra nuevamente.',true)}throw Object.assign(Error(data.error||'No fue posible completar la operación'),{status:response.status})}
 return data;
}
function available(){if(!window.PublicKeyCredential||!navigator.credentials)throw Error('Este navegador no admite passkeys. Usa un navegador compatible en HTTPS.')}
async function login(){
 available();status('loginStatus','Preparando acceso seguro…');
 const {options}=await api({action:'login-options'});options.challenge=unb64(options.challenge);
 if(options.allowCredentials)options.allowCredentials=options.allowCredentials.map(x=>({...x,id:unb64(x.id)}));
 const cred=await navigator.credentials.get({publicKey:options});
 if(!cred)throw Error('No seleccionaste una passkey');
 const response={id:cred.id,rawId:b64(cred.rawId),type:cred.type,response:{authenticatorData:b64(cred.response.authenticatorData),clientDataJSON:b64(cred.response.clientDataJSON),signature:b64(cred.response.signature),userHandle:cred.response.userHandle?b64(cred.response.userHandle):null},clientExtensionResults:cred.getClientExtensionResults()};
 await api({action:'login-verify',response});await load();status('loginStatus','');
}
async function enroll(){
 available();const token=$('invite').value.trim();status('loginStatus','Preparando registro de passkey…');
 const {options}=await api({action:'enroll-options',token});options.challenge=unb64(options.challenge);options.user.id=unb64(options.user.id);
 options.excludeCredentials=(options.excludeCredentials||[]).map(x=>({...x,id:unb64(x.id)}));
 const cred=await navigator.credentials.create({publicKey:options});if(!cred)throw Error('No creaste una passkey');
 const response={id:cred.id,rawId:b64(cred.rawId),type:cred.type,response:{attestationObject:b64(cred.response.attestationObject),clientDataJSON:b64(cred.response.clientDataJSON),transports:cred.response.getTransports?.()||[]},clientExtensionResults:cred.getClientExtensionResults()};
 await api({action:'enroll-verify',token,response});$('invite').value='';status('loginStatus','Passkey registrada. Ahora entra con tu passkey.');
}
async function run(button,fn,id){
 if(busy)return;busy=true;button.disabled=true;
 try{await fn()}catch(e){status(model?id:'loginStatus',e.message||'No se pudo completar',true)}
 finally{busy=false;button.disabled=false}
}
async function load(){
 const data=await api();model=data.dashboard;$('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;$('businessName').textContent=model.display_name;$('memberLabel').textContent='Sesión de '+model.label;
 $('publicProfile').href='/proveedores.html?'+new URLSearchParams({id:model.partner_id});$('description').value=model.description||'';
 $('stats').replaceChildren(...[['Total','total'],['Nuevas','new'],['En proceso','in_progress'],['Cerradas','closed']].map(([label,key])=>{const x=el('div',null,'stat');x.append(el('p',label),el('strong',String(model.stats[key]||0)));return x}));
 $('erpBridge').replaceChildren(bridgeConnectionWidget({api}));
 $('operations').replaceChildren(operationsWidget({api,side:'provider'}));
 renderLeads();renderServices();
}
function renderLeads(){
 const items=model?.requests?.filter(r=>!$('filter').value||r.status===$('filter').value)||[];const root=$('leads');root.replaceChildren();
 if(!items.length){root.append(el('div','No hay solicitudes en esta vista. Las nuevas cotizaciones autorizadas aparecerán aquí.','empty'));return}
 for(const r of items){
  const card=el('article',null,'lead'),top=el('div',null,'lead-top');top.append(el('h3',r.need),el('small',new Date(r.created_at).toLocaleString('es-MX')));card.append(top,el('p',r.goal),el('p',r.details||''),el('p','Correo: '+r.contact),el('p','Teléfono: '+(r.contact_phone||'No registrado')),el('small','Folio: '+r.id));
  const actions=el('div',null,'actions'),select=el('select');select.setAttribute('aria-label','Estado de cotización');for(const s of ['Nueva','En proceso','Cerrada'])select.add(new Option(s,s));select.value=r.status;
  const b=el('button','Guardar estado','ghost');b.addEventListener('click',()=>run(b,async()=>{const d=await api({action:'lead-update',id:r.id,status:select.value});await load();status('message',d.notice)},'message'));actions.append(select,b);card.append(actions);if(r.has_chat)card.append(commercialWidget({id:r.id,api,side:'provider'}),threadWidget({id:r.id,api,ownSide:'provider'}));root.append(card)
 }
}
function serviceCard(s=null){
 const card=el('article',null,'service'),form=el('form'),title=el('input'),desc=el('textarea'),enabled=el('input');title.required=true;title.minLength=3;title.maxLength=120;title.value=s?.title||'';desc.required=true;desc.minLength=5;desc.maxLength=1000;desc.value=s?.description||'';enabled.type='checkbox';enabled.checked=s?.provider_enabled??false;const label=(t,input)=>{const l=el('label',t);l.append(input);return l};const check=el('label',null,'check');check.append(enabled,el('span','Visible en marketplace'));const save=el('button',s?'Guardar servicio':'Crear servicio','primary');save.type='submit';form.append(el('h3',s?s.title:'Nuevo servicio'),label('Título',title),label('Descripción',desc),check,save);
 if(!s){const cancel=el('button','Cancelar','ghost');cancel.type='button';cancel.addEventListener('click',()=>card.remove());form.append(cancel)}
 form.addEventListener('submit',e=>{e.preventDefault();run(save,async()=>{const d=await api({action:s?'service-update':'service-create',id:s?.id,title:title.value,description:desc.value,enabled:enabled.checked});await load();status('message',d.notice)},'message')});card.append(form);return card;
}
function renderServices(){$('serviceList').replaceChildren(...(model?.services||[]).map(s=>serviceCard(s)))}
$('signIn').addEventListener('click',()=>run($('signIn'),login,'loginStatus'));
$('enroll').addEventListener('submit',e=>{e.preventDefault();run(e.submitter,enroll,'loginStatus')});
$('logout').addEventListener('click',()=>run($('logout'),async()=>{await api({action:'logout'});clear();status('loginStatus','Sesión cerrada.')},'message'));
$('filter').addEventListener('change',renderLeads);
$('addService').addEventListener('click',()=>{if(!$('serviceList').querySelector('[data-new]')){const c=serviceCard();c.dataset.new='1';$('serviceList').prepend(c);c.querySelector('input').focus()}});
$('profileForm').addEventListener('submit',e=>{e.preventDefault();run(e.submitter,async()=>{const d=await api({action:'profile-update',description:$('description').value});await load();status('message',d.notice)},'message')});
for(const button of document.querySelectorAll('[data-tab]'))button.addEventListener('click',()=>{for(const tab of document.querySelectorAll('[data-tab]')){tab.setAttribute('aria-selected',String(tab===button));$(tab.dataset.tab).hidden=tab!==button}status('message','')});
window.addEventListener('pageshow',e=>{if(e.persisted){clear();load().catch(()=>{})}});
load().catch(e=>{if(e.status!==401)status('loginStatus',e.message,true)});
