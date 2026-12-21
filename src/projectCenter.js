const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn,cls='ghost')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b};
const field=(label,n)=>{const l=el('label',label,'ce-field');l.append(n);return l};
const input=(type,max,required=false)=>{const n=el('input');n.type=type;if(max)n.maxLength=max;n.required=required;return n};
const area=(placeholder,required=false)=>{const n=el('textarea');n.maxLength=500;n.placeholder=placeholder;n.required=required;return n};
const select=values=>{const n=el('select');for(const [v,label] of Object.entries(values)){const o=el('option',label);o.value=v;n.append(o)}return n};
const categories={progress:'Avance',document:'Documento',plan:'Plano',delivery:'Entrega'};
const kinds={installation:'Instalación',work:'Trabajo'};
const statuses={scheduled:'Programado',in_progress:'En curso',completed:'Terminado',cancelled:'Cancelado'};
const events={evidence_added:'Evidencia añadida',installation_scheduled:'Actividad programada',installation_started:'Actividad iniciada',installation_completed:'Actividad terminada',installation_cancelled:'Actividad cancelada',delivery_observed:'Observaciones del cliente',delivery_accepted:'Entrega confirmada'};
const date=v=>new Date(v).toLocaleString('es-MX',{dateStyle:'medium',timeStyle:'short'});
const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const LIMIT=524288;
async function prepareFile(file){
 if(!file||!['image/jpeg','image/png','application/pdf'].includes(file.type))throw Error('Selecciona una fotografía JPEG/PNG o un PDF.');
 let blob=file,name=file.name;
 // Reencode photos in the browser to strip metadata and reduce upload size.
 if(file.type.startsWith('image/')){
  if(file.size>15*1024*1024)throw Error('La fotografía original debe pesar menos de 15 MB.');
  const img=await createImageBitmap(file);
  try{
   if(img.width*img.height>40e6)throw Error('La resolución de la fotografía es demasiado grande.');
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
   const scale=Math.min(1,1600/Math.max(img.width,img.height));
   for(const factor of [1,.75,.5]){
    canvas.width=Math.max(1,Math.round(img.width*scale*factor));canvas.height=Math.max(1,Math.round(img.height*scale*factor));
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.80));
    if(blob&&blob.size<=LIMIT)break;
   }
   name=file.name.replace(/\.[^.]+$/,'')+'.jpg';
  }finally{img.close()}
 }
 if(!blob||blob.size>LIMIT)throw Error('El archivo debe pesar como máximo 512 KiB. Reduce el tamaño del PDF.');
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
 for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {filename:name,mime:blob.type,content:btoa(binary)};
}
export function projectWidget({id,api,side}){
 const provider=side==='provider',root=el('section',null,'pc-root'),bar=el('div',null,'ce-head'),body=el('div'),feedback=el('p',null,'note'),refresh=button('Actualizar expediente',()=>load());
 feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
 bar.append(el('h3','Project Center'),refresh);root.append(bar,feedback,body);
 let model=null,pending=false;
 async function run(action,payload={},control,download=false){
  if(pending)return;pending=true;refresh.disabled=true;if(control)control.disabled=true;feedback.textContent='Consultando…';
  try{
   const r=await api({action,id,...payload});if(!root.isConnected)return;
   if(download){
    const f=r.file,bytes=Uint8Array.from(atob(f.content),c=>c.charCodeAt(0));
    if(bytes.length!==f.byte_size)throw Error('El archivo recibido está incompleto.');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    if(hash!==f.sha256)throw Error('La integridad del archivo no coincide.');
    if(!root.isConnected)return;
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'})),a=el('a');a.href=url;a.download=f.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
   }else{model=r.projectCenter;render()}
   feedback.textContent=r.notice||'';
  }catch(e){if(root.isConnected)feedback.textContent=e.message||'No se pudo completar la operación.'}
  finally{pending=false;refresh.disabled=false;if(control)control.disabled=false}
 }
 const load=()=>run('project-view');
 function formAction(form,submit,action,collect,confirmation){
  let prior=null,preparing=false;submit.type='submit';form.append(submit);
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(preparing||pending||!form.reportValidity())return;preparing=true;submit.disabled=true;
   try{
    const payload=await collect();if(!root.isConnected||pending)return;
    const signature=JSON.stringify(payload);
    if(!prior||prior.signature!==signature)prior={signature,id:crypto.randomUUID()};
    if(confirmation&&!confirm(confirmation))return;
    await run(action,{...payload,clientOperationId:prior.id},submit)
   }catch(err){feedback.textContent=err.message}finally{preparing=false;submit.disabled=false}
  });
 }
 function section(title){const s=el('section',null,'pc-section');s.append(el('h4',title));return s}
 function render(){
  body.replaceChildren();
  const editable=model.active&&!model.delivery_confirmed_at;
  if(model.delivery_confirmed_at)body.append(el('p','Entrega confirmada el '+date(model.delivery_confirmed_at)+'. El expediente queda en solo lectura.','pc-confirmed'));
  else if(!model.active)body.append(el('p','Proveedor no disponible. El expediente se conserva en solo lectura.','note'));
  const evidence=section('Evidencias y documentos');
  evidence.append(el('p',model.evidence.length+' de 8 archivos · acceso privado para las partes del proyecto.','note'));
  for(const f of model.evidence){
   const row=el('div',null,'pc-item'),info=el('div');info.append(el('strong',f.filename),el('p',categories[f.category]+' · '+Math.ceil(f.byte_size/1024)+' KiB · '+date(f.created_at),'note'));
   if(f.description)info.append(el('p',f.description));const download=button('Descargar',()=>run('project-evidence-get',{evidenceId:f.id},download,true));row.append(info,download);evidence.append(row);
  }
  if(!model.evidence.length)evidence.append(el('p','Todavía no hay evidencias.','note'));
  if(provider&&editable&&model.evidence.length<8){
   const form=el('form'),file=input('file',0,true),category=select(categories),description=area('Describe el avance o documento (opcional)'),submit=el('button','Añadir evidencia','primary');
   file.accept='image/jpeg,image/png,application/pdf';form.append(field('Tipo de evidencia',category),field('Archivo',file),field('Descripción',description),el('p','JPEG/PNG o PDF, hasta 512 KiB por archivo. Las fotos se comprimen al cargar. No incluyas información innecesaria.','note'));
   formAction(form,submit,'project-evidence-add',async()=>({...await prepareFile(file.files[0]),category:category.value,description:description.value}),'¿Añadir este archivo al expediente privado? No se puede sustituir ni eliminar desde el panel.');evidence.append(form)
  }
  const agenda=section('Agenda de trabajos e instalaciones');
  agenda.append(el('p','Horarios mostrados en '+timezone+'.','note'));
  if(!model.installations.length)agenda.append(el('p','No hay actividades programadas.','note'));
  for(const task of model.installations){
   const row=el('div',null,'pc-item'),info=el('div');info.append(el('strong',task.title),el('p',kinds[task.kind]+' · '+date(task.scheduled_at),'note'),el('span',statuses[task.status],'ce-badge'));if(task.note)info.append(el('p',task.note));row.append(info);
   if(provider&&editable&&['scheduled','in_progress'].includes(task.status)){
    const form=el('form'),status=select(task.status==='scheduled'?{in_progress:'Iniciar',cancelled:'Cancelar'}:{completed:'Terminar',cancelled:'Cancelar'}),n=area('Nota o motivo de cancelación'),submit=el('button','Guardar estado','ghost');form.append(field('Actualizar actividad',status),field('Nota',n));
    formAction(form,submit,'project-installation-update',()=>({installationId:task.id,status:status.value,note:n.value}),'¿Registrar el cambio de estado?');row.append(form)
   }
   agenda.append(row)
  }
  if(provider&&editable&&model.stage!=='completed'&&model.installations.length<30){
   const form=el('form'),kind=select(kinds),title=input('text',120,true),when=input('datetime-local',0,true),n=area('Indicaciones para el cliente'),submit=el('button','Programar actividad','primary');
   form.append(field('Tipo',kind),field('Actividad',title),field('Fecha y hora local',when),field('Indicaciones',n));
   formAction(form,submit,'project-installation-create',()=>({kind:kind.value,title:title.value,scheduledAt:new Date(when.value).toISOString(),note:n.value}),'¿Programar esta actividad?');agenda.append(form)
  }
  const delivery=section('Entrega y conformidad');
  if(model.stage!=='completed')delivery.append(el('p','La revisión se habilita cuando el proyecto llegue a Completado.','note'));
  else if(!model.reviews.length)delivery.append(el('p','Pendiente de revisión del cliente.','note'));
  for(const review of model.reviews){const row=el('div',null,'ce-event');row.append(el('strong',review.decision==='accepted'?'Entrega confirmada':'Observaciones del cliente'),el('p',date(review.created_at),'note'));if(review.note)row.append(el('p',review.note));delivery.append(row)}
  if(!provider&&editable&&model.stage==='completed'){
   const open=model.installations.some(v=>['scheduled','in_progress'].includes(v.status));
   if(open)delivery.append(el('p','Hay actividades pendientes. Puedes enviar observaciones, pero aún no confirmar la entrega.','note'));
   const decisions={};if(!open)decisions.accepted='Confirmar conformidad';if(model.reviews.filter(v=>v.decision==='observed').length<10)decisions.observed='Registrar observaciones';
   if(Object.keys(decisions).length){const form=el('form'),decision=select(decisions),n=area('Comentarios; obligatorios si hay observaciones'),submit=el('button','Registrar decisión','primary');form.append(field('Decisión',decision),field('Comentarios',n),el('p','La confirmación registra la conformidad en BRavo y cierra el expediente. No realiza pagos ni sustituye garantías.','note'));formAction(form,submit,'project-delivery-review',()=>({decision:decision.value,note:n.value,confirm:true}),'¿Registrar tu decisión sobre la entrega? La conformidad confirmada es definitiva en el expediente.');delivery.append(form)}
  }
  const history=section('Historial del expediente');
  if(!model.timeline.length)history.append(el('p','Aún no hay movimientos.','note'));
  for(const event of model.timeline){const row=el('div',null,'ce-event');row.append(el('strong',events[event.event]||event.event),el('p',(event.actor_type==='provider'?'Proveedor':'Cliente')+' · '+date(event.created_at),'note'));if(event.note)row.append(el('p',event.note));history.append(row)}
  body.append(evidence,agenda,delivery,history)
 }
 // Load only when the user opens the project dossier, after attachment to the DOM.
 queueMicrotask(()=>{if(root.isConnected)load()});return root;
}
