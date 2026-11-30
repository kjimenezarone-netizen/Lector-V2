# Lector TR5/TR6 y RUC Masivo

El lector procesa TXT de TR5/TR6 y TXT o ZIP de RUC Masivo en el navegador. Permite cruzar trabajadores por documento, revisar las filas originales, filtrar y descargar Excel con trazabilidad. El servicio de estadísticas es optativo.

## Ejecutar en Windows

Instala Node.js 24. Desde la raíz de la copia, ejecuta en PowerShell:

~~~powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
~~~

Abre http://127.0.0.1:8000. En Linux y macOS, usa los mismos comandos con npm en lugar de npm.cmd. El directorio dist es el sitio estático compilado. También se puede servir con un servidor HTTPS institucional. Sirve el sitio por HTTP local o HTTPS para que el navegador habilite los Workers.

Las muestras TR5 y TR6 de esta copia son sintéticas. Incluyen documentos con ceros iniciales, variantes de codificación y repeticiones. Las exportaciones contienen las filas originales cargadas en la consulta.

## Lectura y exportación

| Límite de esta versión | Valor |
| --- | --- |
| TR5/TR6 | Hasta dos archivos, 15 MiB por TXT |
| RUC Masivo | Hasta 20 archivos, 20 MiB por TXT o ZIP, 40 MiB de entrada en total |
| Entradas ZIP y fuentes RUC | Hasta 250 entradas ZIP y 100 TXT por lote |
| Expansión de ZIP | Hasta 20 MiB por TXT y 40 MiB descomprimidos por lote |
| Filas y columnas | Hasta 60 000 filas por lote y 128 columnas por archivo. Hasta 256 columnas distintas en una consulta RUC. |
| Celdas de entrada y Excel | Hasta 1 200 000 posiciones de tabla por lote y 1 500 000 celdas de salida |
| Longitud de línea | Hasta 32 767 caracteres |

Los límites son máximos de entrada y requieren validar el volumen habitual en los equipos de la institución. El motor de lectura comparte reglas entre el Worker y la alternativa para entradas de hasta 2 MiB. El Excel se genera en un Worker cancelable.

Si TR5 y TR6 tienen RUC distintos, se rechaza el cruce. Si un encabezado documental resulta ambiguo, se conservan las filas como identidades no evaluables. Los indicadores de TR6 distinguen una marca, un campo sin marca y un campo no evaluable. Son señales para revisar las fuentes.

El lector TR5/TR6 reconoce columnas separadas por tabulaciones o por barras verticales. La lectura omite los encabezados repetidos y conserva la numeración original de las filas de datos. Al seleccionar o arrastrar nuevos archivos TR5/TR6 se limpian los resultados, filtros y exportaciones de la consulta anterior. El Excel utiliza la intendencia seleccionada al procesar la consulta.

## Pruebas

~~~sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
npm audit --omit=dev --audit-level=high
~~~

Las pruebas de navegador comprueban el flujo TR5/TR6, la carga RUC ZIP, la exportación completa y filtrada, la cancelación y el cierre de consultas. Usan archivos sintéticos y una sesión administrativa simulada.

## Estadísticas y publicación

La compilación local arranca sin URL de estadísticas. Configura el servicio con las instrucciones de apps-script/INSTALACION.md y prueba el acceso desde el origen HTTPS previsto. En la compilación se incluyen la versión, la revisión del código fuente y el hash de los archivos estáticos. Las dependencias se instalan desde el archivo de bloqueo y se sirven desde el mismo sitio.

Para publicar con GitHub Pages, abre **Settings → Pages**, selecciona **Deploy from a branch**, elige `main` y `/docs`, y guarda la configuración. La carpeta `docs/` contiene el sitio compilado, incluido `docs/.nojekyll`. El flujo Validar Lector ejecuta las pruebas y adjunta `dist/` para revisión.

Cuando actualices el lector, ejecuta `npm ci`, `npm test` y `npm run build`. Reemplaza el contenido de `docs/` con el de `dist/`, incluidos los archivos ocultos, y registra el código y la compilación en el mismo commit de `main`. Comprueba el despliegue en Pages y verifica la versión en `version.json` del sitio.

La CSP se incluye en el HTML. El servidor de pruebas agrega también las cabeceras de seguridad. Para un servidor institucional, replica esas cabeceras y habilita HTTPS en el servidor de entrada. Antes del despliegue, verifica navegación en Chrome o Edge de los equipos de trabajo, rendimiento con archivos representativos y el acceso a Apps Script.
