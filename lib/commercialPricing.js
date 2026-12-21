// No floating-point money and no browser-supplied totals.
const fail=()=>{throw Object.assign(new Error('Revisa las cantidades, precios y partidas del presupuesto'),{status:400})};
function scaled(value,decimals,maxWhole){
 if(typeof value!=='string'||!new RegExp('^(?:0|[1-9][0-9]{0,'+(maxWhole-1)+'})(?:\\.[0-9]{1,'+decimals+'})?$').test(value))fail();
 const [integer,fraction='']=value.split('.');
 return BigInt(integer)*10n**BigInt(decimals)+BigInt(fraction.padEnd(decimals,'0'));
}
export function priceQuote(items){
 if(!Array.isArray(items)||items.length<1||items.length>30)fail();
 let total=0n;
 const lines=items.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item))fail();
  const description=typeof item.description==='string'?item.description.trim():'';
  const unit=typeof item.unit==='string'?item.unit.trim():'';
  if(!description||description.length>180||!unit||unit.length>24)fail();
  const quantity=scaled(item.quantity,3,4),unitPrice=scaled(item.unitPrice,2,6);
  if(quantity<=0n)fail();
  const amount=(quantity*unitPrice+500n)/1000n;
  total+=amount;
  return {description,unit,quantity_milli:Number(quantity),unit_price_cents:Number(unitPrice),amount_cents:Number(amount)};
 });
 if(total<=0n||total>1000000000n)fail();
 return {items:lines,total_cents:Number(total)};
}
