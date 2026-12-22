import { operationsWidget } from './operations.js';
import { commercialWidget } from './commercial.js';
import './commercial.css';
import { threadWidget } from './thread.js';
const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const b64=v=>btoa(String.fromCharCode(...new Uint8Array(v))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=v=>Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(v.length/4)*4,'=')),c=>c.charCodeAt(0));
let model=null,epoch=0,busy=false;
function status(id,text,err=false){$(id).textContent=text||'';$(id).classList.toggle('error',err)}
function clear(){epoch++;model=null;$('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;$('stats').replaceChildren();$('operations').replaceChildren();$('leads').replaceChildren();$('message').textContent='';$('accept').checked=false}
async function api(body){
 const generation=epoch,r=await fetch('/api/requests?customer=1',{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const data=await r.json();if(generation!==epoch)throw Error('La sesión cambió');
 if(!r.ok){if(r.status===401&&model){clear();status('loginStatus','Tu sesión terminó. Entra nuevamente.',true)}throw Object.assign(Error(data.error||'No se pudo completar la operación'),{status:r.status})}return data
}
function available(){if(!window.PublicKeyCredential||!navigator.credentials)throw Error('Usa un navegador compatible con passkeys en HTTPS.')}
async function login(){
 available();status('loginStatus','Preparando acceso…');
 const {options}=await api({action:'login-options'});options.challenge=unb64(options.challenge);if(options.allowCredentials)options.allowCredentials=options.allowCredentials.map(x=>({...x,id:unb64(x.id)}));
 const cred=await navigator.credentials.get({publicKey:options});if(!cred)throw Error('No seleccionaste una passkey');
 const response={id:cred.id,rawId:b64(cred.rawId),type:cred.type,response:{authenticatorData:b64(cred.response.authenticatorData),clientDataJSON:b64(cred.response.clientDataJSON),signature:b64(cred.response.signature),userHandle:cred.response.userHandle?b64(cred.response.userHandle):null},clientExtensionResults:cred.getClientExtensionResults()};
 await api({action:'login-verify',response});await load();status('loginStatus','')
}
async function register(){
 available();if(!$('accept').checked)throw Error('Confirma que conservarás tu passkey');
 status('loginStatus','Preparando registro seguro…');
 const {options}=await api({action:'register-options',accept:true});options.challenge=unb64(options.challenge);options.user.id=unb64(options.user.id);options.excludeCredentials=(options.excludeCredentials||[]).map(x=>({...x,id:unb64(x.id)}));
 const cred=await navigator.credentials.create({publicKey:options});if(!cred)throw Error('No se creó la passkey');
 const response={id:cred.id,rawId:b64(cred.rawId),type:cred.type,response:{attestationObject:b64(cred.response.attestationObject),clientDataJSON:b64(cred.response.clientDataJSON),transports:cred.response.getTransports?.()||[]},clientExtensionResults:cred.getClientExtensionResults()};
 await api({action:'register-verify',response});$('accept').checked=false;status('loginStatus','Cuenta creada. Entra con tu passkey para comenzar.')
}
async function load(){
 const {dashboard}=await api();model=dashboard;$('workspace').hidden=false;$('login').hidden=true;$('logout').hidden=false;
 $('stats').replaceChildren(...[['Total','total'],['Nuevas','new'],['En proceso','in_progress'],['Cerradas','closed']].map(([name,key])=>{const x=el('div',null,'stat');x.append(el('p',name),el('strong',String(model.stats[key]||0)));return x}));
 $('operations').replaceChildren(operationsWidget({api,side:'customer'}));
 const leads=$('leads');leads.replaceChildren();if(!model.requests.length){leads.append(el('p','Aún no tienes cotizaciones. Solicita una desde el marketplace.','empty'));return}
 for(const item of model.requests){
  const card=el('article',null,'lead'),top=el('div',null,'lead-top'),title=el('div');title.append(el('h3',item.business),el('small',item.need+' · '+new Date(item.created_at).toLocaleDateString('es-MX')));top.append(title,el('span',item.status,'pill'));card.append(top,el('p',item.goal),el('p',item.details||''),el('p','Teléfono de contacto: '+(item.contact_phone||'No registrado')),el('small','Folio '+item.id),commercialWidget({id:item.id,api,side:'customer'}),threadWidget({id:item.id,api,ownSide:'customer'}));leads.append(card)
 }
}
async function run(button,fn){if(busy)return;busy=true;button.disabled=true;try{await fn()}catch(e){status(model?'message':'loginStatus',e.message,true)}finally{busy=false;button.disabled=false}}
$('signIn').addEventListener('click',()=>run($('signIn'),login));$('register').addEventListener('click',()=>run($('register'),register));$('refresh').addEventListener('click',()=>run($('refresh'),load));$('logout').addEventListener('click',()=>run($('logout'),async()=>{await api({action:'logout'});clear();status('loginStatus','Sesión cerrada.')}));
window.addEventListener('pageshow',e=>{if(e.persisted){clear();load().catch(()=>{})}});load().catch(e=>{if(e.status!==401)status('loginStatus',e.message,true)});
