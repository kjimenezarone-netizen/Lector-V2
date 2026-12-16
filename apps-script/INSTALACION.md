# Instalación y configuración del backend del Lector

## 1. Descripción

El Lector TR5, TR6 y RUC Masivo procesa archivos
y genera documentos Excel localmente.

Google Apps Script proporciona el servicio de
estadísticas y autenticación administrativa.

Los archivos originales y los datos personales
procesados no se envían al servicio de estadísticas.

## 2. Archivos del backend

- Code.gs: API, autenticación, sesiones y estadísticas.
- Seguridad.gs: derivación criptográfica de contraseñas.
- backend.test.cjs: pruebas funcionales locales.
- seguridad.test.cjs: pruebas criptográficas locales.

Los archivos de pruebas no se copian a Google Apps Script.

## 3. Propiedades del proyecto

| Propiedad | Descripción |
| --- | --- |
| ADMIN_USER | Usuario administrativo |
| ADMIN_PASSWORD_SALT | Salt aleatorio de 128 bits en hexadecimal |
| ADMIN_PASSWORD_HASH | Hash PBKDF2 de 256 bits en hexadecimal |
| TELEMETRY_MODE | OFF, ANONYMOUS o INSTITUTIONAL |
| SPREADSHEET_ID | Identificador de la hoja de estadísticas |
| INSTITUTIONAL_DOMAIN | Dominio institucional autorizado |
| OFFICES_BY_USER | Asignación de cuentas a intendencias |

ADMIN_LOGIN_LIMIT es una propiedad interna gestionada
por el backend para limitar intentos fallidos.

No almacenar contraseñas originales en las propiedades,
el código fuente, archivos JSON ni el repositorio.

## 4. Autenticación administrativa

El panel administrativo utiliza un usuario y contraseña.

Configuración criptográfica:

- Algoritmo: PBKDF2-HMAC-SHA256.
- Iteraciones: 600000.
- Salt: 16 bytes aleatorios.
- Hash: 32 bytes.
- Codificación: hexadecimal en minúsculas.
- Longitud de contraseña: 12 a 128 unidades UTF-16.
- Longitud máxima del usuario: 100 unidades UTF-16.

Se recomienda una contraseña única y aleatoria
de al menos 20 caracteres.

La contraseña original no debe incorporarse al código.

Las sesiones administrativas tienen una duración máxima
de 30 minutos y pueden finalizar antes si expira la caché.

El cierre de sesión revoca el token correspondiente.

El cambio del usuario, salt o hash invalida las sesiones
administrativas asociadas a la configuración anterior.

El backend limita globalmente los intentos fallidos
de autenticación a diez dentro de una ventana de diez minutos.

## 5. Modos de estadísticas

OFF:

- Deshabilita el registro de estadísticas.
- El Dashboard no consulta los registros.

ANONYMOUS:

- Registra métricas declaradas por el cliente.
- No verifica la identidad institucional del visitante.
- No debe interpretarse como evidencia de identidad.

INSTITUTIONAL:

- Requiere identidad válida de Google Workspace.
- Verifica el dominio y la intendencia autorizada.
- Utiliza sesiones independientes de la sesión administrativa.

Ejemplo sintetico de OFFICES_BY_USER:

    {"inspectora@example.test":"IRE-LAMBAYEQUE"}

No utilizar Session.getEffectiveUser() como identidad
del visitante.

## 6. Instalación en Google Apps Script

1. Abrir el proyecto vinculado a la hoja de estadísticas.
2. Incorporar el contenido actualizado de Code.gs.
3. Incorporar Seguridad.gs como archivo independiente.
4. Configurar las propiedades de la secuencia de comandos.
5. Ejecutar inicializar cuando corresponda preparar la hoja.
6. Verificar los permisos y la configuración del despliegue.
7. Actualizar la implementación de la aplicación web.
8. Realizar las pruebas de integración.

Conservar las hojas historicas existentes.

No cambiar el modo de estadísticas sin autorización.

## 7. Configuración del frontend

Configurar la URL HTTPS autorizada del backend.

Variables de configuración:

- LEC_API_URL
- LEC_API_CREDENTIALS
- LEC_TELEMETRY_MODE

El modo de telemetría del frontend debe coincidir
con el modo configurado en Google Apps Script.

La disponibilidad de cookies y la autenticación
institucional dependen del despliegue y del navegador.

Puede requerirse una pasarela institucional del mismo
origen cuando la integración entre orígenes no sea viable.

No incluir credenciales administrativas en
lector.config.json ni en archivos publicados.

## 8. API

| Petición | Función |
| --- | --- |
| GET | Estado del servicio y versión de API |
| POST LOGIN | Autenticación con usuario y contraseña |
| POST DASHBOARD | Consulta mediante token administrativo |
| POST LOGOUT | Revocación del token |
| POST TELEMETRY_SESSION | Sesión de telemetría institucional |
| POST evento | Registro controlado de estadísticas |

Las solicitudes POST utilizan JSON con Content-Type:

    text/plain;charset=UTF-8

Las solicitudes administrativas deben utilizar
únicamente los campos admitidos por cada operación.

No registrar contraseñas ni tokens en consola.

## 9. Estadísticas y privacidad

El registro de estadísticas utiliza siete columnas.

El Dashboard consulta hasta los últimos 5000 eventos
y muestra los últimos 50 registros.

Se aplican controles de validación, frecuencia,
deduplicación y caché temporal.

Las estadísticas no almacenan archivos originales,
textos de reportes, DNI, RUC ni correos personales.

La política de retención debe ser definida por
el responsable institucional de los datos.

## 10. Validaciones

Ejecutar localmente:

    npm test
    npm run test:browser
    npm audit
    npm audit --omit=dev

Antes de habilitar una nueva implementación:

- Comprobar el acceso administrativo autorizado.
- Comprobar el rechazo de credenciales incorrectas.
- Verificar el cierre de sesión.
- Verificar la invalidación de sesiones anteriores.
- Comprobar el funcionamiento del Dashboard.
- Verificar el registro de estadísticas.
- Verificar el funcionamiento local sin conexión al backend.

Las pruebas locales no sustituyen las pruebas
de integración con Google Apps Script.

## 11. Referencias

- https://developers.google.com/apps-script/guides/web
- https://developers.google.com/apps-script/reference/base/session
- https://developers.google.com/apps-script/guides/properties
