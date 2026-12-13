# Publicación y Actualización de Yuyelight Launcher (1.2.0)

Esta guía documenta la configuración oficial de **`albertoandresri-byte/yuyelot`**, la separación estricta entre variables de AI Studio y secretos de GitHub Actions, y el flujo seguro de compilación, pruebas en Windows y publicación.

---

## 1. Configuración oficial y separación de entornos

| Variable | Valor oficial | Ámbito | Notas de seguridad |
| --- | --- | --- | --- |
| `YUYELIGHT_GH_OWNER` | `albertoandresri-byte` | Público (`config/updater.json`, `.env`) | Dato público del repositorio (no es un secreto). |
| `YUYELIGHT_GH_REPO` | `yuyelot` | Público (`config/updater.json`, `.env`) | Dato público del repositorio (no es un secreto). |
| `YUYELIGHT_UPDATE_CHANNEL` | `stable` | Público (`stable` o `beta`) | `stable` usa `latest.yml`; `beta` usa `beta.yml`. |
| `YUYELIGHT_MODPACK_MANIFEST_URL` | `https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json` | Público (HTTPS) | Manifiesto oficial del modpack con respaldo automático en `config/pack.json` local. |
| `GITHUB_TOKEN` | Inyectado automáticamente por GitHub Actions | **Solo GitHub Actions** | Con `permissions: contents: write`. **Nunca** en AI Studio, frontend ni ejecutables. |

> **Importante:** No confundas las variables de AI Studio con los secretos de GitHub Actions. Tampoco incluyas tokens privados (PAT) en el código fuente, `package.json`, `config/updater.json` ni en el instalador.

---

## 2. Flujo recomendado: compilar y probar ANTES de publicar

No publiques una release oficial hasta validar el instalador NSIS, la versión portable y el lanzamiento en Windows x64:

1. **Asegúrate de que `desktop/` y `.github/workflows/release-windows.yml` estén subidos a `albertoandresri-byte/Yuyelot`.**
2. En GitHub → **Actions** → **Yuyelight Windows Release (NSIS + Portable)** → **Run workflow**:
   - `channel`: `stable`
   - `publish_release`: **`false`** (desmarcado por defecto)
3. GitHub Actions compilará en `windows-latest` sin publicar release y subirá en **Artifacts**:
   - `Yuyelight-Launcher-Setup-1.2.0-x64.exe` (NSIS por usuario, sin privilegios de administrador)
   - `Yuyelight-Launcher-Portable-1.2.0-x64.exe` (Portable x64)
   - `latest.yml` (metadatos y firmas SHA-512) y `.blockmap`
4. Descarga los artefactos en Windows x64 y supera las pruebas de instalación NSIS, portable, login Microsoft, verificación de los 26 mods y entrada al servidor `srv2270762.hstgr.cloud:25565`.

---

## 3. Cómo publicar una versión oficial (solo tras superar pruebas)

1. Incrementa `version` en `desktop/package.json` siguiendo versionado semántico (ej. `1.2.0` → `1.2.1` o `1.3.0-beta.1`).
   - **No modifiques `packVersion` en `desktop/config/pack.json`** si el modpack no ha cambiado.
2. Documenta los cambios en `CHANGELOG.md`.
3. Publica mediante etiqueta Git (usa automáticamente `secrets.GITHUB_TOKEN` con `contents: write`):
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

---

## 4. Comportamiento NSIS vs Portable y conservación de datos

- **Instalador NSIS por usuario (distribución principal):**
  - Configurado con `perMachine: false` y `allowElevation: false` para actualizar sin privilegios de administrador.
  - Utiliza `electron-updater` con HTTPS obligatorio, verificación **SHA-512**, bloqueo de downgrades, bloqueo si Minecraft está abierto y reinicio seguro (`quitAndInstall()`).
  - Conserva intactos en `%APPDATA%\.yuyelight-launcher`: sesión Microsoft cifrada con `safeStorage`, preferencias, Minecraft, modpacks, mundos (`saves/`), capturas (`screenshots/`), configuraciones personales y addons opcionales.
- **Edición Portable (alternativa):**
  - `electron-updater` **no** sobrescribe automáticamente un ejecutable portable en ejecución.
  - Yuyelight avisa si existe nueva versión, muestra las notas de versión y puede descargar y verificar por SHA-512 el nuevo ejecutable en `updates/` sin tocar tus datos.

---

## 5. Manifiesto oficial (`modpack-manifest.json`) y actualizaciones del Modpack

El archivo real **`modpack-manifest.json`** en la raíz del repositorio contiene los 26 mods verificados de **Homestead Colonies v1.0.0** (SHA-1, tamaño, Minecraft 1.21.1, NeoForge 21.1.268, Java 21) y queda disponible por HTTPS en:

`https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json`

Si el archivo todavía no se ha subido a la rama `main`, Yuyelight utiliza automáticamente `config/pack.json` local sin mostrar errores.

Cuando quieras distribuir una versión futura del modpack (`1.0.1`, `1.1.0`, etc.) sin actualizar el launcher:
1. Actualiza `packVersion`, `releaseNotes` y únicamente los mods modificados (con sus hashes SHA-1/SHA-512) en `modpack-manifest.json` y haz push a `main`.
2. Al comprobar actualizaciones del modpack, el launcher descargará **solo los archivos modificados**, creará copia de seguridad automática, verificará hashes y revertirá ante cualquier error conservando mundos y ajustes.
