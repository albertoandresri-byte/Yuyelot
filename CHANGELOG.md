# Changelog — Yuyelight Launcher

## [1.2.0] - 2026-12-13
### Auto-Updater del Launcher
- Integración con `electron-updater` y GitHub Releases (`latest.yml` / `beta.yml`) con verificación estricta **SHA-512**, control semántico sin downgrades, HTTPS obligatorio, progreso real de descarga, cancelación, reanudación HTTP Range, reintentos limitados e historial de actualizaciones.
- Bloqueo de instalación mientras Minecraft está en ejecución y detección de reversión tras reinicio.
- Configuración de `electron-builder.config.cjs` para instalador principal **Windows NSIS por usuario** (`perMachine: false`, `allowElevation: false`) y edición **Portable x64** alternativa con comportamiento transparente.
- Flujo de publicación automatizado en `.github/workflows/release-windows.yml` sin secretos ni repositorios hardcodeados.

### Actualizador Independiente del Modpack
- Separación total entre versión del launcher (`1.2.0`) y versión del modpack Homestead Colonies (`1.0.0`).
- Cálculo diferencial de mods (descarga únicamente los archivos modificados), vista de dependencias afectadas y tamaño de descarga.
- Copia de seguridad obligatoria previa a cada actualización, restauración manual de versiones anteriores y reversión automática ante fallos de integridad o descarga.
- Conservación garantizada de sesión Microsoft cifrada (`safeStorage`), preferencias, `saves/`, `screenshots/`, `options.txt` y `config/`.

### Inventario Completo (26 Mods) y Nueva Sección Addons
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (`Minecraft 1.21.1` + `NeoForge 21.1.268`) con sus hashes SHA-1 exactos, separación cliente/servidor (`Xaero's Minimap` y `Xaero's World Map` marcados como solo cliente) y dependencias declaradas (incluyendo `Tree Physics` → `Sable` y el ecosistema `MineColonies`).
- Nueva pestaña **Addons** con las 11 categorías oficiales (`Construcción`, `Decoración`, `Agricultura`, `Animales`, `Exploración`, `Mapas`, `Física`, `Rendimiento`, `Interfaz`, `MineColonies`, `Calidad de vida`), filtro por categoría, instalación/desinstalación segura y bloqueo estricto de paquetes incompatibles (Bedrock `.mcaddon`/`.mcpack`/`.mcworld`, cargadores o versiones distintas).

## [1.0.0] - 2026-12-13
- Primera versión auditada de Yuyelight Launcher Desktop para **Minecraft 1.21.1** + **NeoForge 21.1.268**.
- Conexión directa a `srv2270762.hstgr.cloud:25565` con generación dinámica de `servers.dat` y `--quickPlayMultiplayer`.
- Descarga, verificación SHA-1 y extracción de librerías nativas Windows x64.
- Autenticación oficial Microsoft cifrada con `Electron safeStorage` (modo offline desactivado).
- Verificación de los 26 mods oficiales y panel de diagnóstico del sistema.
