# Changelog — Yuyelight Launcher

## [1.2.2] - 2026-12-13
### Selector de Temas Visuales en Ajustes
- Nuevo selector de **4 temas visuales** en Ajustes con aplicación instantánea y guardado persistente entre reinicios y actualizaciones:
  - **Yuyelight** (Crepúsculo violeta y oro cálido — tema predeterminado original).
  - **Bosque Esmeralda** (Musgo nocturno y acentos esmeralda).
  - **Forja Nether** (Obsidiana volcánica y brasas ámbar).
  - **Hielo Glacial** (Noche ártica y cristal celeste).
- Publicación automática en GitHub Releases desde Actions (promoción directa sin quedarse en borrador).
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (`packVersion 1.0.0`), mundos, configuraciones y sesión Microsoft cifrada.

## [1.2.1] - 2026-12-13
### Motor Oficial de Addons (Modrinth v2 + CurseForge v1) y Descargas Seguras
- Reemplazadas todas las URLs CDN estáticas del catálogo de addons por resolución en vivo contra **Modrinth API v2** (filtrado estricto por Minecraft `1.21.1` + `NeoForge`) y **CurseForge API v1** (`GET /v1/mods/{modId}/files/{fileId}/download-url` mediante `x-api-key` en servidor/entorno).
- Descargas atómicas con archivo temporal `.part`, reanudación HTTP `Range` (`206 Partial Content`), cancelación mediante `AbortSignal`, reintentos limitados y verificación obligatoria de tamaño + `SHA-1`/`SHA-512` antes del renombrado final.
- Diagnósticos HTTP diferenciados para **400, 401, 403, 404, 429 y 500** indicando proveedor, archivo y causa probable.
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (`packVersion 1.0.0` sin cambios), mundos, configuraciones y sesión Microsoft cifrada.
- Corregido el script `build:exe` en `.github/workflows/release-windows.yml` para pruebas sin publicación.

## [1.2.0] - 2026-12-13
### Configuración Oficial y Publicación Segura
- Configuración oficial aplicada al repositorio **`albertoandresri-byte/yuyelot`** en canal **`stable`**, sin tokens ni secretos en el código frontend ni en el ejecutable.
- `YUYELIGHT_MODPACK_MANIFEST_URL` vacía intencionadamente: el launcher usa **`config/pack.json`** como manifiesto local sin reportar errores.
- Manejo limpio de repositorios sin releases publicadas todavía (HTTP 404 en `releases/latest` tratado como estado actualizado sin falsos errores).
- Código fuente completo del cliente de escritorio sincronizado en `desktop/` y empaquetado en `public/Yuyelight-Launcher-Desktop-yuyelight-v1-2-0.zip`.
- Flujo `.github/workflows/release-windows.yml` actualizado para compilar desde `desktop/` con modo de pruebas previas (`publish_release: false` por defecto en `workflow_dispatch`) y publicación mediante `secrets.GITHUB_TOKEN` (`contents: write`).

### Auto-Updater del Launcher
- Integración con `electron-updater` y GitHub Releases (`latest.yml` / `beta.yml`) con verificación estricta **SHA-512**, control semántico sin downgrades, HTTPS obligatorio, progreso real de descarga, cancelación, reanudación HTTP Range, reintentos limitados e historial de actualizaciones.
- Bloqueo de instalación mientras Minecraft está en ejecución y detección de reversión tras reinicio.
- Configuración de `electron-builder.config.cjs` para instalador principal **Windows NSIS por usuario** (`perMachine: false`, `allowElevation: false`) y edición **Portable x64** alternativa.

### Gestor Inteligente del Modpack y Verificación
- Separación total entre versión del launcher (`1.2.0`) y versión del modpack Homestead Colonies (`1.0.0`).
- Instalación, actualización diferencial (descarga únicamente los archivos modificados), reparación y verificación de integridad SHA-1 de los 26 mods oficiales.
- Copia de seguridad obligatoria previa a cada actualización, restauración manual de versiones anteriores y reversión automática ante fallos.
- Conservación garantizada de sesión Microsoft cifrada (`safeStorage`), preferencias, `saves/`, `screenshots/`, `options.txt` y `config/`.

### Inventario Completo (26 Mods) y Catálogo de Addons
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (`Minecraft 1.21.1` + `NeoForge 21.1.268` + `Java 21`) con hashes SHA-1 exactos, separación cliente/servidor (`Xaero's Minimap` y `Xaero's World Map` marcados como solo cliente) y dependencias declaradas (`Tree Physics` → `Sable` y ecosistema `MineColonies`).
- Sección **Addons** con las 11 categorías oficiales, metadatos completos, instalación/desinstalación segura y bloqueo estricto de paquetes Bedrock o cargadores incompatibles.

## [1.0.0] - 2026-12-13
- Primera versión auditada de Yuyelight Launcher Desktop para **Minecraft 1.21.1** + **NeoForge 21.1.268**.
- Conexión directa a `srv2270762.hstgr.cloud:25565` con generación dinámica de `servers.dat` y `--quickPlayMultiplayer`.
- Descarga, verificación SHA-1 y extracción de librerías nativas Windows x64.
- Autenticación oficial Microsoft cifrada con `Electron safeStorage` (modo offline desactivado).
- Verificación de los 26 mods oficiales y panel de diagnóstico del sistema.
