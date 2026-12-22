# Fase 08.1 — Cotizaciones conectadas
Piloto ALUXOR (giro ERP Vidriería) y BosqueReal (Carpintería).
1. El proveedor abre la solicitud vinculada a una cuenta de cliente y comparte expresamente su acceso ERP.
2. Un propietario o administrador activo del workspace ERP usa un código temporal del proveedor correspondiente, consulta solicitudes compartidas y selecciona una cotización guardada del giro correcto.
3. El proxy obtiene el concepto, folio, versión, total final, condiciones y vigencia del ERP; no usa importes enviados por el navegador. El importe se representa por una partida consolidada (cantidad 1), sin exponer costos internos o contactos del cliente.
4. El proveedor revisa el borrador privado en BRavo y confirma su envío. Antes de enviar puede actualizar la misma cotización; después queda congelada. No se publica nada automáticamente.
5. Tras la aceptación, el proveedor comparte el proyecto si procede. Se propone el mismo ID de cotización original para asociarlo con la cotización aceptada en el ERP.
La migración 013 es aditiva. No escribe en Supabase. Un vínculo ERP por cotización/solicitud, sin sincronizar automáticamente precios o aceptaciones. Acceso temporal independiente por proveedor, incluso con workspace compartido. No se importan solicitudes anónimas ni cerradas, ni las que tengan un presupuesto activo.
Pruebas locales: node --test test/erp-bridge.test.js.
