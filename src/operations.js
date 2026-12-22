import { commercialWidget } from './commercial.js';
import { threadWidget } from './thread.js';
import './operations.css';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn,cls='ghost')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b};
const date=v=>new Date(v).toLocaleString('es-MX',{dateStyle:'medium',timeStyle:'short'});
const stages={accepted:'Aceptado',planning:'Planeación',in_progress:'En ejecución',ready:'Listo para entrega',completed:'Completado'};
const labels={request_received:'Nueva solicitud',message_received:'Nuevo mensaje',quote_sent:'Presupuesto recibido',quote_accepted:'Presupuesto aceptado',quote_rejected:'Presupuesto rechazado',quote_withdrawn:'Presupuesto retirado',project_stage:'Cambio de etapa',evidence_added:'Nueva evidencia',installation_scheduled:'Actividad programada',installation_started:'Actividad iniciada',installation_completed:'Actividad terminada',installation_cancelled:'Actividad cancelada',delivery_observed:'Observaciones del cliente',delivery_accepted:'Entrega confirmada',installation_soon:'Actividad en las próximas 24 h',installation_overdue:'Actividad pendiente de inicio',project_stale:'Proyecto sin movimientos durante 7 días o más',delivery_pending:'Entrega pendiente de conformidad'};
const tasks={scheduled:'Programado',in_progress:'En curso'};
export function operationsWidget({api,side}){
 const provider=side==='provider',root=el('section',null,'op-root panel'),head=el('div',null,'ce-head'),heading=el('div'),feedback=el('p',null,'note op-status'),summary=el('div',null,'op-summary'),tabs=el('div',null,'op-tabs'),content=el('div'),detail=el('section',null,'op-detail');
 const refresh=button('Actualizar',()=>load(true));heading.append(el('h2',provider?'Centro operativo':'Actividad y avisos'),el('p','Avisos internos · '+Intl.DateTimeFormat().resolvedOptions().timeZone,'note'));head.append(heading,refresh);
 feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');detail.hidden=true;
 root.append(head,feedback,summary,tabs,content,detail);
 let model=null,pending=false,view='notifications',onlyUnread=true,timer;
 const tabDefs=[['notifications','Notificaciones'],['agenda','Agenda'],['projects','Proyectos']];
 function open(request,need,business){
  detail.replaceChildren();detail.hidden=false;
  const title=el('div',null,'ce-head');title.append(el('h3',(provider?need:business+' · '+need)||'Expediente'),button('Cerrar',()=>{detail.hidden=true;detail.replaceChildren()}));
  detail.append(title,commercialWidget({id:request,api,side,initiallyOpen:true}),threadWidget({id:request,api,ownSide:side}));
  detail.scrollIntoView({behavior:'smooth',block:'start'});detail.tabIndex=-1;detail.focus({preventScroll:true});
 }
 function renderTabs(){
  tabs.replaceChildren();
  for(const [key,label] of tabDefs){const text=key==='notifications'&&model?.notificationStats.unread?label+' ('+model.notificationStats.unread+')':label;
   const b=button(text,()=>{view=key;renderTabs();renderContent()},'op-tab');b.setAttribute('aria-pressed',String(view===key));tabs.append(b)}
 }
 function renderSummary(){
  summary.replaceChildren();
  const cards=[['No leídas',model.notificationStats.unread],['Próximas 24 h',model.taskStats.upcoming],['Inicio pendiente',model.taskStats.overdue],['Proyectos activos',model.projectStats.active]];
  for(const [label,n] of cards){const box=el('div',null,'op-stat');box.append(el('small',label),el('strong',String(n)));summary.append(box)}
 }
 function line(title,context,meta,request,need,business,opts={}){
  const row=el('article',null,'op-row'+(opts.unread?' op-unread':'')),text=el('div',null,'op-info'),top=el('div',null,'op-row-title');
  top.append(el('strong',title));if(opts.badge)top.append(el('span',opts.badge,opts.urgent?'op-badge urgent':'op-badge'));
  text.append(top,el('p',context,'op-context'));if(meta)text.append(el('p',meta,'note'));
  const acts=el('div',null,'op-actions'),go=button('Abrir expediente',()=>open(request,need,business));
  acts.append(go);
  if(opts.key&&!opts.read){const read=button('Marcar leído',()=>mark([opts.key]),'ghost');acts.append(read)}
  row.append(text,acts);return row;
 }
 function renderContent(){
  if(!model)return;content.replaceChildren();
  if(view==='notifications'){
   const bar=el('div',null,'ce-head'),filter=button(onlyUnread?'Mostrar todas':'Solo no leídas',()=>{onlyUnread=!onlyUnread;renderContent()});
   const visible=model.notifications.filter(n=>!onlyUnread||!n.read_at),keys=visible.filter(n=>!n.read_at).map(n=>n.key);
   bar.append(el('h3',onlyUnread?'No leídas':'Todas las notificaciones'),filter);
   if(keys.length)bar.append(button('Marcar visibles como leídas',()=>mark(keys)));content.append(bar);
   for(const n of visible){
    const reminder=n.kind.startsWith('installation_')&&n.scheduled_at;
    const detailText=n.kind==='project_stage'&&n.detail?stages[n.detail]||'':n.detail||'';
    content.append(line(labels[n.kind]||'Movimiento',n.business+' · '+n.need,(detailText?detailText+' · ':'')+(reminder?'Programado: ':'')+date(n.at),n.request_id,n.need,n.business,{key:n.key,read:!!n.read_at,unread:!n.read_at,badge:n.priority===3?'Inicio pendiente':n.priority===2?'Importante':!n.read_at?'Nuevo':null,urgent:n.priority===3}))
   }
   if(!visible.length)content.append(el('p',onlyUnread?'No tienes notificaciones pendientes.':'Aún no hay notificaciones.','empty'));
   if(model.notificationStats.total>model.notifications.length)content.append(el('p','Mostrando hasta 100 avisos, con no leídos primero. Marca los visibles para consultar los siguientes.','note'));
  }else if(view==='agenda'){
   content.append(el('h3','Trabajos e instalaciones pendientes'),el('p',model.taskStats.in_progress+' en curso · '+model.taskStats.overdue+' sin iniciar a la hora programada.','note'));
   for(const t of model.agenda)content.append(line(t.title,t.business+' · '+t.need,(t.kind==='installation'?'Instalación':'Trabajo')+' · '+date(t.scheduled_at),t.request_id,t.need,t.business,{badge:t.overdue?'Inicio pendiente':tasks[t.status],urgent:t.overdue}));
   if(!model.agenda.length)content.append(el('p','No hay actividades pendientes.','empty'));
   if(model.taskStats.total>model.agenda.length)content.append(el('p','Mostrando las próximas 50 actividades ordenadas por fecha.','note'));
  }else{
   content.append(el('h3','Proyectos'),el('p',model.projectStats.awaiting_delivery+' pendientes de conformidad · '+model.projectStats.confirmed+' confirmados'+(provider?' · '+model.projectStats.stale+' sin actividad reciente':''),'note'));
   for(const p of model.projects)content.append(line(p.need,p.business,'Último movimiento: '+date(p.last_activity),p.request_id,p.need,p.business,{badge:p.delivery_confirmed_at?'Entrega confirmada':!p.active?'Solo lectura':provider&&p.stale?'Sin actividad':stages[p.stage],urgent:provider&&p.stale}));
   if(!model.projects.length)content.append(el('p','Los presupuestos aceptados aparecerán aquí.','empty'));
   if(model.projects.length===50)content.append(el('p','Hasta 50 proyectos. Consulta el historial de cotizaciones para ver más.','note'));
  }
 }
 async function request(body,manual){
  if(pending||!root.isConnected)return;pending=true;refresh.disabled=true;
  if(manual)feedback.textContent='Consultando…';
  try{const result=await api(body);if(!root.isConnected)return;const next=result.operations;if(JSON.stringify(next)!==JSON.stringify(model)){model=next;renderSummary();renderTabs();renderContent()}feedback.textContent=result.notice||'Actualizado '+new Date().toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'})}
  catch(err){if(root.isConnected)feedback.textContent=err.message||'No se pudo consultar el centro operativo.'}
  finally{pending=false;refresh.disabled=false}
 }
 const load=manual=>request({action:'operations-view'},manual);
 const mark=keys=>request({action:'operations-read',keys},true);
 queueMicrotask(()=>{if(root.isConnected)load(true)});
 // No background messages or paid schedules. Refresh only during an open, visible authenticated panel.
 timer=setInterval(()=>{if(!root.isConnected){clearInterval(timer);return}if(document.visibilityState==='visible'&&root.getClientRects().length)load(false)},60000);
 return root;
}
