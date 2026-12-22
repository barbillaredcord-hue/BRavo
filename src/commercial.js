import { bridgeProjectWidget, bridgeDraftWidget } from './erpBridge.js';
import { projectWidget } from './projectCenter.js';
import { priceQuote } from '../lib/commercialPricing.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const money=cents=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(cents)/100);
const date=v=>new Date(v).toLocaleString('es-MX',{dateStyle:'medium',timeStyle:'short'});
const labels={sent:'Pendiente de respuesta',expired:'Vencido',accepted:'Aceptado',rejected:'Rechazado',withdrawn:'Retirado',planning:'Planeación',in_progress:'En ejecución',ready:'Listo para entrega',completed:'Completado'};
const stages=['accepted','planning','in_progress','ready','completed'];
const events={quote_sent:'Presupuesto enviado',quote_accepted:'Presupuesto aceptado',quote_rejected:'Presupuesto rechazado',quote_withdrawn:'Presupuesto retirado',project_stage:'Etapa actualizada'};
const btn=(text,fn,cls='ghost')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b};
function field(label,input){const l=el('label',label);l.className='ce-field';l.append(input);return l}
function input(type,placeholder,max){const n=el('input');n.type=type;n.placeholder=placeholder;if(max)n.maxLength=max;return n}
export function commercialWidget({id,api,side,initiallyOpen=false}){
 const provider=side==='provider',root=el('section',null,'ce-root'),toggle=btn('Ver presupuesto y proyecto',()=>{
  content.hidden=!content.hidden;toggle.textContent=content.hidden?'Ver presupuesto y proyecto':'Ocultar presupuesto y proyecto';if(!content.hidden&&!loaded)load()
 }),content=el('div'),feedback=el('p',null,'note'),body=el('div',null,'ce-content');
 content.hidden=!initiallyOpen;if(initiallyOpen)toggle.textContent='Ocultar presupuesto y proyecto';
 const refresh=btn('Actualizar expediente',()=>load());
 content.append(refresh,feedback,body);root.append(toggle,content);
 let pending=false,loaded=false,model=null;
 async function call(action,payload={},button){
  if(pending)return;pending=true;if(button)button.disabled=true;refresh.disabled=true;feedback.textContent='Consultando…';
  try{const result=await api({action,id,...payload});if(!root.isConnected)return;loaded=true;model=result.commercial;render();feedback.textContent=result.notice||''}
  catch(e){if(root.isConnected)feedback.textContent=e.message||'No se pudo completar la operación'}
  finally{pending=false;refresh.disabled=false;if(button)button.disabled=false}
 }
 function load(){return call('commercial-view')}
 function quoteForm(){
  const section=el('div',null,'ce-section'),form=el('form'),rows=el('div',null,'ce-lines'),total=el('strong','Total: —','ce-total'),note=el('p','Los precios deben incluir los impuestos y cargos aplicables. BRavo no calcula impuestos ni cobra al cliente.','note'),terms=el('textarea'),days=input('number','15'),submit=el('button','Enviar presupuesto','primary');
  section.append(el('h3','Nuevo presupuesto'),note,form);
  terms.maxLength=1000;terms.placeholder='Alcance, materiales, plazos y condiciones (opcional)';days.min=1;days.max=30;days.step=1;days.value='15';days.required=true;
  let attempt=null;
  const collect=()=>[...rows.children].map(row=>({description:row.querySelector('[data-role=description]').value,unit:row.querySelector('[data-role=unit]').value,quantity:row.querySelector('[data-role=quantity]').value,unitPrice:row.querySelector('[data-role=price]').value}));
  function preview(){try{total.textContent='Total: '+money(priceQuote(collect()).total_cents)}catch{total.textContent='Total: —'}}
  function add(){
   if(rows.children.length>=30)return;
   const row=el('div',null,'ce-line');
   const desc=input('text','Ej. Cancel de baño',180),unit=input('text','Pieza, m², servicio',24),qty=input('text','1'),price=input('text','0.00');
   for(const [n,key] of [[desc,'description'],[unit,'unit'],[qty,'quantity'],[price,'price']]){n.dataset.role=key;n.required=true}
   qty.inputMode='decimal';price.inputMode='decimal';qty.value='1';unit.value='pieza';
   const remove=btn('Quitar partida',()=>{if(rows.children.length>1){row.remove();preview()}});
   row.append(field('Concepto',desc),field('Unidad',unit),field('Cantidad',qty),field('Precio unitario MXN',price),remove);rows.append(row);
  }
  rows.addEventListener('input',preview);add();submit.type='submit';
  form.append(rows,btn('Agregar partida',add),total,field('Vigencia (días)',days),field('Condiciones',terms),submit);
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(pending||!form.reportValidity())return;
   const items=collect();let priced;try{priced=priceQuote(items)}catch(err){feedback.textContent=err.message;return}
   const payload={items,validityDays:Number(days.value),terms:terms.value};
   const signature=JSON.stringify(payload);if(!attempt||attempt.signature!==signature)attempt={signature,id:crypto.randomUUID()};
   if(!confirm('¿Enviar este presupuesto por '+money(priced.total_cents)+'? Una vez enviado no se puede editar.'))return;
   await call('quote-send',{...payload,clientOperationId:attempt.id},submit)
  });
  return section
 }
 function renderQuote(q){
  const box=el('article',null,'ce-section'),head=el('div',null,'ce-head');
  head.append(el('h3','Presupuesto '+q.version),el('span',labels[q.status]||q.status,'ce-badge'));
  box.append(head,el('p','Enviado '+date(q.created_at)+' · Vigente hasta '+date(q.valid_until),'note'));
  const table=el('table',null,'ce-table'),thead=el('thead'),tr=el('tr');for(const title of ['Concepto','Cantidad','Precio','Importe'])tr.append(el('th',title));thead.append(tr);table.append(thead);
  const tbody=el('tbody');for(const line of q.items||[]){const r=el('tr');for(const value of [line.description,(Number(line.quantity_milli)/1000)+' '+line.unit,money(line.unit_price_cents),money(line.amount_cents)])r.append(el('td',value));tbody.append(r)}table.append(tbody);
  const wrap=el('div',null,'ce-scroll');wrap.append(table);box.append(wrap,el('strong','Total: '+money(q.total_cents),'ce-total'));
  if(q.terms)box.append(el('h4','Condiciones'),el('p',q.terms));
  if(q.status==='sent'&&model.open&&!provider){
   box.append(el('p','Revisa el importe y las condiciones. Aceptar registra tu decisión y abre el seguimiento del proyecto; no realiza un pago.','note'));
   const actions=el('div',null,'actions'),accept=btn('Aceptar presupuesto',()=>{if(confirm('¿Aceptas el presupuesto '+q.version+' por '+money(q.total_cents)+' y sus condiciones? No se realizará ningún cobro.'))call('quote-accept',{quoteId:q.id,confirm:true},accept)},'primary'),reject=btn('Rechazar',()=>{if(confirm('¿Rechazar este presupuesto?'))call('quote-reject',{quoteId:q.id,confirm:true},reject)});
   actions.append(accept,reject);box.append(actions)
  }
  if(provider&&model.active&&['sent','expired'].includes(q.status)){const withdraw=btn('Retirar presupuesto',()=>{if(confirm('¿Retirar este presupuesto? Se conservará en el historial.'))call('quote-withdraw',{quoteId:q.id,confirm:true},withdraw)});box.append(withdraw)}
  return box
 }
 function projectCard(p){
  const section=el('div',null,'ce-section'),head=el('div',null,'ce-head');head.append(el('h3','Seguimiento del proyecto'),el('span',labels[p.stage]||p.stage,'ce-badge'));section.append(head);
  const rail=el('ol',null,'ce-steps');stages.forEach((stage,i)=>{const li=el('li',labels[stage],i<=stages.indexOf(p.stage)?'done':'');rail.append(li)});section.append(rail);
  section.append(el('p','Última actualización: '+date(p.updated_at),'note'));
  const next=stages[stages.indexOf(p.stage)+1];
  if(provider&&model.active&&next){const form=el('form'),n=el('textarea'),advance=el('button','Avanzar a '+labels[next],'primary');n.maxLength=500;n.placeholder='Nota para el cliente (opcional)';advance.type='submit';form.append(field('Nota de avance',n),advance);form.addEventListener('submit',e=>{e.preventDefault();if(confirm('¿Registrar la etapa '+labels[next]+'?'))call('project-stage',{stage:next,note:n.value},advance)});section.append(form)}
  return section
 }
 function render(){
  body.replaceChildren();
  if(!model.active)body.append(el('p','Proveedor no disponible. El historial se conserva en solo lectura.','note'));
  if(model.project)body.append(projectCard(model.project),projectWidget({id,api,side}),bridgeProjectWidget({id,api,side}));
  if(!model.quotes.length)body.append(el('p','Todavía no hay presupuestos para esta solicitud.','note'));
  for(const q of model.quotes)body.append(renderQuote(q));
  if(provider&&model.open&&!model.project&&!model.quotes.some(q=>['sent','expired','accepted'].includes(q.status))&&model.quotes.length<30)body.append(bridgeDraftWidget({id,api,onSent:load}),quoteForm());
  if(model.timeline.length){
   const timeline=el('section',null,'ce-section');timeline.append(el('h3','Historial comercial'));for(const event of model.timeline){const e=el('div',null,'ce-event');e.append(el('strong',events[event.event]||event.event),el('p','Presupuesto '+event.version+(event.stage?' · '+labels[event.stage]:'')+' · '+date(event.created_at),'note'));if(event.note)e.append(el('p',event.note));timeline.append(e)}body.append(timeline)
  }
 }
 if(initiallyOpen)queueMicrotask(()=>{if(root.isConnected)load()});
 return root
}
