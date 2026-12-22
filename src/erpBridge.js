import './erpBridge.css';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn,cls='ghost')=>{const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b};
const labels={pending:'Pendiente de producción',cutting:'En corte',fabricating:'Fabricando',assembly:'Armado',ready:'Listo para instalación',installing:'En instalación',delivered:'Entrega reportada por el ERP',rejected:'Rechazado en el ERP'};
const date=v=>new Date(v).toLocaleString('es-MX',{dateStyle:'medium',timeStyle:'short'});

export function bridgeConnectionWidget({api}){
 const root=el('section',null,'panel eb-root'),head=el('div',null,'ce-head'),content=el('div'),feedback=el('p',null,'note'),secretBox=el('div',null,'eb-secret');secretBox.hidden=true;
 feedback.setAttribute('role','status');let pending=false,model=null;
 const toggle=button('Conectar ERP',()=>{content.hidden=!content.hidden;toggle.textContent=content.hidden?'Conectar ERP':'Ocultar conexión';if(!content.hidden)run('bridge-view');else clearSecret()});
 head.append(el('h2','ERP Bridge'),toggle);root.append(head,content);content.hidden=true;content.append(feedback,secretBox);const body=el('div');content.append(body);
 function clearSecret(){secretBox.replaceChildren();secretBox.hidden=true}
 async function run(action,payload={}){
  if(pending)return;pending=true;feedback.textContent='Consultando…';clearSecret();
  try{const r=await api({action,...payload});if(!root.isConnected)return;model=r.connection;render();feedback.textContent=r.notice||'';
   if(r.token){const label=el('p','Código de vinculación de un solo uso (30 minutos). Pégalo en BRTuNegocio → Empresas BRavo.','note'),field=el('input');field.readOnly=true;field.type='text';field.autocomplete='off';field.value=r.token;field.setAttribute('aria-label','Código temporal de ERP');
    const copy=button('Copiar código',async()=>{try{await navigator.clipboard.writeText(field.value);feedback.textContent='Código copiado. No lo compartas.'}catch{field.select();feedback.textContent='Selecciona y copia el código manualmente.'}}),hide=button('Ocultar código',clearSecret);secretBox.append(label,field,copy,hide);secretBox.hidden=false;
   }
  }catch(e){if(root.isConnected)feedback.textContent=e.message||'No se pudo conectar'}finally{pending=false}
 }
 function render(){
  body.replaceChildren();
  if(model){body.append(el('p','Workspace: '+model.workspace_id,'note'),el('p',model.shared_projects+' expedientes compartidos · '+(model.connected?'Conexión permanente activa':model.token_active?'Código vigente hasta '+date(model.expires_at):'Pendiente de vincular'),'note'))}
  if(model?.connected){
   body.append(el('p','La conexión se conserva al cerrar sesión o recargar. Solo los administradores autorizados del workspace pueden consultar tus solicitudes y expedientes.','note'),button('Actualizar conexión',()=>run('bridge-view')),button('Desvincular ERP',()=>{if(confirm('¿Desvincular este proveedor? Se conservará el historial y se necesitará otro código para volver a conectar.'))run('bridge-disconnect',{confirm:true})}));return;
  }
  const form=el('form'),workspace=el('input'),label=el('label','Identificador del workspace de BRTuNegocio'),submit=el('button',model?'Generar nuevo código temporal':'Vincular workspace y generar código','primary');workspace.type='text';workspace.required=true;workspace.maxLength=36;workspace.value=model?.workspace_id||'';workspace.readOnly=!!model;workspace.placeholder='UUID mostrado en Integraciones de BRTuNegocio';
  submit.type='submit';label.append(workspace);form.append(label,el('p','La conexión es exclusiva de este proveedor. Confirma que el workspace pertenece a tu negocio. Para generar el código, inicia sesión con tu passkey hace menos de cinco minutos.','note'),submit);
  form.addEventListener('submit',async e=>{e.preventDefault();if(pending||!form.reportValidity())return;if(!confirm('¿Vincular este proveedor al workspace indicado y emitir un código temporal? El vínculo de workspace quedará fijo.'))return;submit.disabled=true;await run('bridge-token',{workspaceId:workspace.value.trim(),confirm:true});submit.disabled=false});
  body.append(form);
  if(model?.token_active)body.append(button('Revocar código',()=>{if(confirm('¿Revocar el código actual de integración?'))run('bridge-revoke',{confirm:true})}));
  body.append(el('p','El código se consume al activar la conexión; no se guarda en el navegador. La conexión solo permite consultar las solicitudes y proyectos compartidos expresamente. No transfieras el código a terceros.','note'));
 }
 return root;
}
export function bridgeProjectWidget({id,api,side}){
 const provider=side==='provider',root=el('section',null,'eb-project'),body=el('div'),feedback=el('p',null,'note');root.hidden=!provider;root.append(el('h4','Avances de BRTuNegocio'),feedback,body);let pending=false;
 feedback.setAttribute('role','status');
 async function run(action='bridge-status',payload={}){
  if(pending)return;pending=true;feedback.textContent='Consultando…';
  try{const r=await api({action,id,...payload});if(!root.isConnected)return;
   if(!provider&&!r.link?.erp_status){root.hidden=true;return}root.hidden=false;body.replaceChildren();
   if(r.link?.erp_status)body.append(el('strong',labels[r.link.erp_status]||'Avance registrado'),el('p','Actualizado '+date(r.link.source_updated_at)+' · Información reportada por el taller. No sustituye la conformidad del cliente.','note'));
   else body.append(el('p','Aún no se han sincronizado avances.','note'));
   if(provider){
    if(!r.management)body.append(el('p','Primero vincula el workspace en ERP Bridge.','note'));
    else{
     body.append(el('p',r.link?.enabled?'Compartido con BRTuNegocio':'No compartido','note'));
     if(r.management.external_quote_id)body.append(el('p','Cotización ERP: '+r.management.external_quote_id,'note'));
     if(r.link?.enabled||r.management.can_share){
      const enabled=!r.link?.enabled;
      body.append(button(enabled?'Compartir proyecto':'Dejar de compartir',()=>{if(confirm(enabled?'¿Compartir los conceptos e importe del presupuesto aceptado con el workspace vinculado? No se enviarán correo de contacto, mensajes ni archivos.':'¿Deshabilitar este expediente en el puente? Se conservará el historial.'))run('bridge-share',{enabled,confirm:true})},enabled?'primary':'ghost'))
     }
    }
   }
   body.append(button('Actualizar avance ERP',()=>run()));feedback.textContent=r.notice||'';
  }catch(e){if(root.isConnected&&provider)feedback.textContent=e.message||'No se pudo consultar la integración';else root.hidden=true}
  finally{pending=false}
 }
 queueMicrotask(()=>{if(root.isConnected)run()});return root;
}

export function bridgeDraftWidget({id,api,onSent}){
 const root=el('section',null,'eb-project'),body=el('div'),feedback=el('p',null,'note');
 root.append(el('h4','Cotización desde BRTuNegocio'),feedback,body);feedback.setAttribute('role','status');let pending=false;
 async function run(action='bridge-draft-view',payload={}){
  if(pending)return;pending=true;feedback.textContent='Consultando…';
  try{
   const r=await api({action,id,...payload});if(!root.isConnected)return;body.replaceChildren();feedback.textContent=r.notice||'';
   if(!r.connected){body.append(el('p','Primero vincula este proveedor con BRTuNegocio.','note'));return}
   const d=r.draft;
   if(d?.sent_quote_id){body.append(el('p','Presupuesto importado y enviado. Folio ERP: '+d.source_folio));if(action==='bridge-draft-send')onSent();return}
   if(r.canImport||d?.shared){
    const enabled=!d?.shared;
    body.append(button(enabled?'Compartir solicitud con BRTuNegocio':'Retirar solicitud del ERP',()=>{if(confirm(enabled?'¿Compartir esta solicitud para elaborar el presupuesto en el ERP vinculado? No se comparten datos de contacto.':'¿Retirar el acceso a esta solicitud?'))run('bridge-request-share',{enabled,confirm:true})},enabled?'primary':'ghost'));
   }
   if(d?.shared&&d.items){
    const money=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(n)/100);
    body.append(el('p','Borrador privado · '+d.source_folio+' · versión '+d.source_version));
    for(const i of d.items)body.append(el('p',i.description+' · '+Number(i.quantity_milli)/1000+' '+i.unit+' · '+money(i.amount_cents)));
    body.append(el('strong','Total: '+money(d.total_cents)),el('p','Vigencia: '+d.validity_days+' días'),el('p',d.terms||'Sin condiciones adicionales'));
    if(r.canImport)body.append(button('Enviar presupuesto importado',()=>{if(confirm('¿Enviar este presupuesto por '+money(d.total_cents)+' al cliente? Confirma que el importe incluye impuestos y cargos aplicables.'))run('bridge-draft-send',{externalQuoteId:d.external_quote_id,sourceVersion:d.source_version,importedAt:new Date(d.imported_at).toISOString(),confirm:true})},'primary'));
   }else if(d?.shared)body.append(el('p','En BRTuNegocio, entra a Integraciones y selecciona una cotización de esta empresa.','note'));
   body.append(button('Actualizar borrador ERP',()=>run()));
  }catch(e){if(root.isConnected)feedback.textContent=e.message||'No se pudo consultar la integración'}finally{pending=false}
 }
 queueMicrotask(()=>{if(root.isConnected)run()});return root;
}
