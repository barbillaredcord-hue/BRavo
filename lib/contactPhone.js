// Phone format validation, not ownership or reachability verification.
export const QUOTE_PHONE_CONSENT='bravo-quote-phone-v1';
export const PARTNER_PHONE_CONSENT='bravo-partner-phone-v1';
export function normalizePhone(value){
 if(typeof value!=='string'||value.length>40)return null;
 const input=value.trim();
 if(!/^\+?[0-9 ()-]+$/.test(input))return null;
 const compact=input.replace(/[ ()-]/g,'');
 if(/^[1-9][0-9]{9}$/.test(compact))return '+52'+compact;
 if(compact.startsWith('+52')&&!/^\+52[1-9][0-9]{9}$/.test(compact))return null;
 return /^\+[1-9][0-9]{7,14}$/.test(compact)?compact:null;
}
