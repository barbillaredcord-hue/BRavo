export default function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({ok:false,error:'Method not allowed'});}
 return res.status(403).json({ok:false,error:'Las solicitudes comerciales están pausadas hasta habilitar proveedores verificados.'});
}
