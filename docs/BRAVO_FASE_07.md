# BRavo — Fase 07: Operations & Notifications

## Centro operativo
Los paneles autenticados de proveedores y clientes incluyen notificaciones internas, agenda consolidada y listado de proyectos. Cada fila abre el expediente comercial y la conversación autorizada directamente, incluso cuando la solicitud no figura entre las últimas 100 del historial.

- Nuevas solicitudes vinculadas a cuenta, mensajes recibidos, decisiones de presupuestos, cambios de etapa, evidencias, instalaciones y entrega se derivan de registros reales. No se copia el texto privado de los mensajes al aviso.
- Aviso de actividad programada dentro de 24 horas y nueva alerta independiente cuando llega la hora sin haberse iniciado. No se confunde una actividad en curso con atraso de terminación (el sistema todavía no dispone de fecha de finalización prevista).
- Proveedor: proyectos sin movimiento durante siete días; la alerta vuelve a ser nueva después de un nuevo movimiento y otro período de inactividad.
- Cliente: confirmación de entrega pendiente, cuando el proyecto está completado y no quedan actividades abiertas.
- Recibos de lectura por cuenta o miembro, idempotentes y persistentes en PostgreSQL. El servidor vuelve a verificar la existencia y pertenencia de cada aviso antes de registrar lectura. El lote se rechaza completo si contiene un identificador ajeno o vencido.
- La bandeja conserva hasta 100 avisos visibles, con no leídos primero; los eventos históricos tienen ventana de 90 días; los recordatorios vigentes permanecen mientras aplica su condición. La agenda muestra hasta 50 actividades abiertas y el listado hasta 50 proyectos. Los contadores abarcan toda la selección autorizada.

## Seguridad y límites del piloto
- Solo las solicitudes con consentimiento de cuenta y cliente autenticado participan. Los clientes conservan el historial si el proveedor es suspendido, pero ya no ven recordatorios activos. Un miembro suspendido o revocado no puede leer ni marcar avisos.
- Cada consulta usa sesiones independientes, origen exacto, SQL parametrizado y scope de cliente/proveedor. Sin archivos, secretos, mensajes completos ni contactos en la bandeja.
- Los avisos se recalculan al abrir/actualizar el panel y cada 60 segundos mientras permanece visible. No hay correo, WhatsApp, push del sistema ni una tarea programada fuera de sesión. Sin contrataciones, costos de mensajería o cambios a configuración de Vercel.
- La migración 010 crea recibos e índice para la agenda activa. No crea proyectos, cuentas ni notificaciones ficticias. No agrega funciones serverless ni modifica otras bases.
- El expediente conserva identificadores internos para una futura integración con BRTuNegocio; no se conecta ni modifica el ERP en esta fase. Próximo paso: piloto con cuentas reales, política de retención de recibos y entrega de notificaciones fuera de sesión con consentimiento.

## Verificación
Pruebas de PostgreSQL en PGlite, compilación Vite y prueba en rama temporal de Neon. La validación con usuarios reales y Touch ID permanece pendiente.
