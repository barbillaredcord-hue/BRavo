# BRavo — Fase 02 · Marketplace piloto
## Alcance
- Solo ALUXOR (canceles, aluminio y vidrio, espejos) y BosqueReal (closets/cocinas, muebles/escritorios, melamina). No se asignan dominios, direcciones, precios ni contactos comerciales no comprobados.
- Migración aditiva 005, inicialmente dos borradores y seis servicios inactivos. La publicación se realiza de forma explícita desde Admin > Comunidad > Marketplace piloto, tras revisar las fichas. No confunde un perfil gestionado por BRavo con un dominio verificado.
- Solo esos perfiles publicados, activos y con cotizaciones habilitadas pueden recibir solicitudes. El servidor deriva negocio, servicio, categoría y estado de la base de datos.
- El formulario recopila correo y descripción, consentimiento versionado, sin almacenar la solicitud en localStorage. El folio se genera en el servidor; los reintentos con el mismo identificador de cliente no duplican el registro.
- Límites iniciales: 10 intentos por IP/hora, 3 por correo/día, 30 cotizaciones globales/hora. Los identificadores de cuota se derivan con HMAC y una clave aleatoria del servidor almacenada en Neon; no se guarda IP en claro en la tabla de cuotas. No equivale a verificar la identidad o el correo del solicitante. Los límites son conservadores y los intentos rechazados pueden consumir alguna cuota.
- Las solicitudes se registran en la bandeja existente de Admin. No se envían correos, WhatsApp, notificaciones externas ni se procesan pagos.
- La suspensión retira el perfil y bloquea nuevos envíos; mantiene solicitudes previas. Publicar/suspender registra auditoría persistente.
- El registro de terceros continúa independiente y no puede usar la ruta piloto.
## Activación
1. Probar la migración en PostgreSQL local y en una rama temporal de la base Neon de BRavo.
2. Aplicar 005 únicamente al proyecto y rama de BRavo identificados y autorizados.
3. Desplegar la versión, revisar perfiles y publicar desde Admin (o realizar la activación explícitamente autorizada).
4. Comprobar catálogo, búsqueda, acceso no autorizado y recepción de una solicitud de prueba con datos sintéticos aislados. Nunca mezclar otras bases ni crear solicitudes comerciales ficticias en producción.
## Pendientes antes de abrir a terceros
Verificación de identidad y propiedad de dominio, membresías y roles por proveedor, verificación de correo y controles antifraude adicionales, política de privacidad/retención revisada, limpieza programada de contadores antiguos, alertas de nuevas solicitudes y seguimiento del cliente, pagos y suscripciones solo tras validar el piloto.
