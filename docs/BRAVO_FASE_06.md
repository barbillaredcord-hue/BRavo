# BRavo — Fase 06: Project Center

El expediente nace del proyecto creado por una cotización aceptada. Está disponible desde Business Center y Customer Center, sin cuentas nuevas ni enlaces públicos.

## Funciones
- Evidencias de avance, planos, documentos y entrega. El proveedor adjunta JPEG/PNG/PDF. El cliente descarga desde su propio expediente. Las fotos se recomprimen en el navegador y se intenta eliminar metadatos de origen; el servidor valida tamaño, formato básico, nombre y SHA-256. La descarga comprueba integridad y se entrega como archivo, nunca como PDF incrustado.
- Agenda de trabajos e instalaciones: fecha/hora UTC, presentación en la zona del navegador, estado programado → en curso → terminado, o cancelado con motivo. Una reprogramación es una cancelación y nueva actividad.
- Conformidad del cliente: tras completar el proyecto registra observaciones o confirma la entrega. No puede confirmar con actividades pendientes. La conformidad cierra el expediente en solo lectura y conserva el historial. No es una firma certificada, cobro ni renuncia a garantías.
- Registro de acciones, actor, fecha, entidad y nota. Una repetición de la misma operación no genera otro evento. Control de revisión del proyecto evita mutaciones concurrentes sobre una revisión obsoleta.

## Seguridad y alcance piloto
- Sesiones WebAuthn separadas, origen estricto, cookies seguras y consultas parametrizadas; autorización por propietario de la solicitud o miembro del proveedor publicado, verificada en cada operación, incluyendo descargar.
- Archivos privados almacenados en Neon (bytea), no se publican URLs ni se devuelven bytes en listados. 8 archivos de 512 KiB por proyecto; 30 actividades; 10 observaciones más la confirmación. Sin edición o eliminación de evidencias desde el panel. No se provisiona almacenamiento externo ni se realizan cargos/pagos desde esta fase.
- La validación por firma de archivo no sustituye análisis antivirus o validación integral de documentos. El piloto no está pensado para originales pesados ni documentos sensibles innecesarios. Antes de escalar: almacenamiento de objetos privado, análisis de archivos, retención/eliminación autorizada y cuotas globales.
- Los proveedores suspendidos pierden su acceso; los clientes conservan su historial en lectura.
- Migración 009 aditiva, sin datos de ejemplo. Mantiene las doce funciones Vercel existentes. La integración ERP BRTuNegocio queda preparada conceptualmente mediante identificadores de proyecto; no se conecta ni modifica el ERP.

## Verificación
`npm test`, `npm run build`, prueba de migración en rama Neon temporal; flujo real de acceso y dispositivos con un proyecto piloto por validar con sus titulares.
