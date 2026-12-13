# Publicación y Actualización de Yuyelight Launcher (1.2.0)

Esta guía documenta las variables, secretos y pasos necesarios para publicar nuevas versiones del **launcher** y del **modpack Homestead Colonies** de forma completamente independiente.

---

## 1. Datos que debe configurar el administrador

Por seguridad, el código fuente **no incluye ningún repositorio inventado ni tokens de publicación**. Antes de activar las actualizaciones automáticas en GitHub Releases, define:

| Variable / Secreto | Dónde se configura | Ejemplo / Descripción |
| --- | --- | --- |
| `YUYELIGHT_GH_OWNER` | `config/updater.json`, `.env` o variables de compilación | Usuario u organización de GitHub propietaria del repositorio (ej. `tu-organizacion`). |
| `YUYELIGHT_GH_REPO` | `config/updater.json`, `.env` o variables de compilación | Nombre exacto del repositorio donde se publican las GitHub Releases (ej. `yuyelight-launcher`). |
| `GH_TOKEN` / `GITHUB_TOKEN` | **GitHub Actions Secrets** (nunca en el código) | Token con permiso `contents: write`. GitHub Actions proporciona `secrets.GITHUB_TOKEN` automáticamente. |
| `YUYELIGHT_UPDATE_CHANNEL` | Opcional (`stable` o `beta`) | Selecciona el canal por defecto (`latest.yml` para `stable`, `beta.yml` para `beta`). |
| `YUYELIGHT_MODPACK_MANIFEST_URL` | Opcional en `config/updater.json` | URL HTTPS de un archivo `modpack-manifest.json` para actualizaciones independientes del modpack. |

> **Importante:** Nunca escribas `GH_TOKEN` ni ningún PAT de GitHub en `package.json`, `config/updater.json` ni en commits del repositorio.

---

## 2. Cómo publicar una nueva versión del Launcher (NSIS + Portable)

1. Incrementa `version` en `package.json` siguiendo versionado semántico (ej. `1.2.0` → `1.2.1` o `1.3.0-beta.1`).
   - **No modifiques `packVersion` en `config/pack.json`** si el modpack no ha cambiado.
2. Documenta los cambios en `CHANGELOG.md`.
3. Crea y sube una etiqueta Git:
   - **Canal estable (`latest.yml`):**
     ```bash
     git tag v1.2.0
     git push origin v1.2.0
     ```
   - **Canal beta (`beta.yml`):**
     ```bash
     git tag v1.3.0-beta.1
     git push origin v1.3.0-beta.1
     ```
4. El flujo `.github/workflows/release-windows.yml` ejecutará en `windows-latest`:
   - Instalador principal **Windows NSIS por usuario** (`perMachine: false`, `allowElevation: false`), que permite actualizaciones sin privilegios de administrador.
   - Distribución alternativa **Windows Portable x64** (`Yuyelight-Launcher-Portable-<version>-x64.exe`).
   - Metadatos `latest.yml` (o `beta.yml`) con firmas **SHA-512** y `.blockmap` para descargas diferenciales.

---

## 3. Comportamiento NSIS vs Portable

- **Instalador NSIS (distribución principal recomendada):**
  - Utiliza `electron-updater` con comprobación de versión semántica (sin downgrades), descarga HTTPS con progreso real, verificación SHA-512, bloqueo si Minecraft está en ejecución y reinicio seguro mediante `quitAndInstall()`.
  - Conserva intactas las carpetas de usuario en `%APPDATA%\.yuyelight-launcher`: sesión cifrada de Microsoft (`safeStorage`), preferencias, Minecraft, modpacks, mundos (`saves/`), capturas (`screenshots/`), configuraciones personales y addons opcionales.
- **Edición Portable (distribución alternativa):**
  - `electron-updater` **no** sobrescribe automáticamente un ejecutable portable en ejecución.
  - Cuando detecta una versión nueva, Yuyelight avisa al usuario, muestra las notas de versión y puede descargar y verificar por SHA-512 el nuevo ejecutable en la carpeta `updates/` para sustituirlo manualmente sin perder ningún dato de `%APPDATA%\.yuyelight-launcher`.

---

## 4. Actualización independiente del Modpack Homestead Colonies

La versión del modpack (`packVersion`, actualmente `1.0.0`) está desacoplada de la versión del launcher (`1.2.0`).

Para publicar una actualización del modpack sin obligar a reinstalar el launcher:

1. Genera un archivo JSON (`modpack-manifest.json`) servido por **HTTPS** (por ejemplo, adjunto en una GitHub Release o en tu CDN estático) con los campos `packVersion`, `minecraftVersion`, `loader`, `loaderVersion` y el array `mods` (cada mod con `id`, `name`, `fileName`, `version`, `sizeBytes`, `sha1`, `downloadUrl`, `side`, `isDependency`, `dependencies`).
2. Configura `YUYELIGHT_MODPACK_MANIFEST_URL` en `config/updater.json`.
3. Al comprobar actualizaciones desde la pestaña **Modpack**, el launcher:
   - Calcula las diferencias exactas (mods añadidos, actualizados, eliminados y dependencias afectadas).
   - Muestra el tamaño real de la descarga diferencial.
   - Crea automáticamente una copia de seguridad en `%APPDATA%\.yuyelight-launcher\backups\`.
   - Descarga **únicamente los archivos nuevos o modificados** y verifica cada archivo por tamaño y hash SHA-1/SHA-512.
   - Si ocurre cualquier error, revierte automáticamente a la copia anterior.
   - Conserva en todo momento `saves/`, `screenshots/`, `options.txt`, `config/` y los addons opcionales del jugador.
