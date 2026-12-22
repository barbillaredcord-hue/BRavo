# BRavo — Teléfonos de contacto (migración 012)
- Nuevas solicitudes de cotización (invitado o cuenta) y solicitudes de incorporación de empresas requieren teléfono, con formato nacional mexicano de 10 dígitos o código internacional explícito. Se normaliza en servidor; no supone verificación por SMS ni titularidad.
- Consentimiento de teléfono explícito y versionado, independiente de los consentimientos históricos de cotización/conversación. Se conserva fecha del consentimiento y se verifica antes de mostrar el número.
- Cliente ve su propio teléfono, proveedor asignado ve el contacto de sus solicitudes autorizadas y administración ve contactos en sus bandejas. El número del negocio solicitado permanece en la bandeja privada de incorporación; no se publica ni se transfiere automáticamente a otros sistemas.
- Los registros existentes conservan sus valores y muestran “No registrado”. No se rellenan teléfonos retroactivamente. La API de registro no ejecuta DDL.
- No se envían teléfonos por ERP Bridge, catálogo, búsquedas, mensajería automática ni se crean nuevos datos reales para probar.
