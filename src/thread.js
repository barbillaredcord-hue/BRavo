// Shared plain-text conversation UI. No attachments, links or HTML are rendered.
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
export function threadWidget({id,api,ownSide}){
 const root=el('section',null,'thread'),open=el('button','Ver conversación','ghost'),content=el('div');open.type='button';content.hidden=true;root.append(open,content);
 let pending=false,attempt=null,loaded=false;
 const list=el('div',null,'thread-list'),feedback=el('p',null,'note'),tools=el('div',null,'actions'),refresh=el('button','Actualizar','ghost'),form=el('form'),input=el('textarea'),send=el('button','Enviar mensaje','primary');
 refresh.type='button';send.type='submit';input.maxLength=1000;input.required=true;input.placeholder='Escribe sobre esta cotización…';input.setAttribute('aria-label','Mensaje para esta cotización');
 form.hidden=true;form.append(input,send);tools.append(refresh);content.append(list,tools,feedback,form);
 function render(data){
  if(!root.isConnected)return;
  list.replaceChildren();
  if(!data.messages?.length)list.append(el('p','Aún no hay mensajes.','note'));
  for(const m of data.messages||[]){
   const box=el('article',null,'thread-message'+(m.sender_type===ownSide?' own':''));
   box.append(el('small',(m.sender_type===ownSide?'Tú':m.sender_type==='provider'?'Proveedor':'Cliente')+' · '+new Date(m.created_at).toLocaleString('es-MX')),el('p',m.body));list.append(box)
  }
  form.hidden=!data.writable;feedback.textContent=data.writable?'Últimos 100 mensajes. No compartas contraseñas, datos bancarios ni documentos privados.':'Conversación de solo lectura.';
 }
 async function load(){
  if(pending)return;pending=true;refresh.disabled=true;open.disabled=true;
  try{render(await api({action:'thread',id}));loaded=true}catch(e){feedback.textContent=e.message}
  finally{pending=false;refresh.disabled=false;open.disabled=false}
 }
 open.addEventListener('click',()=>{content.hidden=!content.hidden;open.textContent=content.hidden?'Ver conversación':'Ocultar conversación';if(!content.hidden&&!loaded)load()});
 refresh.addEventListener('click',load);
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(pending||!form.reportValidity())return;
  const message=input.value.trim();if(!message)return;
  if(!attempt||attempt.message!==message)attempt={message,id:crypto.randomUUID()};
  pending=true;send.disabled=true;refresh.disabled=true;
  try{const data=await api({action:'message-send',id,message,clientMessageId:attempt.id});render(data);input.value='';attempt=null}
  catch(e){if(root.isConnected)feedback.textContent=e.message}
  finally{pending=false;send.disabled=false;refresh.disabled=false}
 });
 return root;
}
