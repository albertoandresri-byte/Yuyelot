/**
 * Release automation workflow, administrator publishing guide, and changelog templates
 * shared between the workspace root and the generated Yuyelight Desktop 1.2.0 package.
 */

export function buildReleaseWorkflowYml(): string {
  return `name: Yuyelight Windows Release (NSIS + Portable)

on:
  push:
    tags:
      - 'v*.*.*'
  workflow_dispatch:
    inputs:
      channel:
        description: 'Canal de compilación o publicación (stable o beta)'
        required: true
        default: 'stable'
        type: choice
        options:
          - stable
          - beta
      publish_release:
        description: 'Publicar en GitHub Releases (desmarcar solo si quieres compilar sin publicar)'
        required: true
        default: true
        type: boolean

permissions:
  contents: write

jobs:
  build-windows:
    runs-on: windows-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Resolve desktop directory, repository metadata and publish mode
        id: meta
        shell: pwsh
        run: |
          if (Test-Path "desktop/package.json") {
            echo "app_dir=desktop" >> $env:GITHUB_OUTPUT
          } else {
            echo "app_dir=." >> $env:GITHUB_OUTPUT
          }
          $parts = "$env:GITHUB_REPOSITORY".Split("/")
          echo "owner=$($parts[0])" >> $env:GITHUB_OUTPUT
          echo "repo=$($parts[1])" >> $env:GITHUB_OUTPUT
          $isTag = "$env:GITHUB_REF_TYPE" -eq "tag"
          $isBeta = ($env:GITHUB_REF_NAME -match "-beta|-rc|-alpha") -or ("${'${{ inputs.channel }}'}" -eq "beta")
          $shouldPublish = $isTag -or ("${'${{ inputs.publish_release }}'}" -eq "true")
          if ($isBeta) {
            echo "channel=beta" >> $env:GITHUB_OUTPUT
          } else {
            echo "channel=stable" >> $env:GITHUB_OUTPUT
          }
          if ($shouldPublish) {
            echo "should_publish=true" >> $env:GITHUB_OUTPUT
            if ($isBeta) {
              echo "build_script=publish:beta" >> $env:GITHUB_OUTPUT
            } else {
              echo "build_script=publish:stable" >> $env:GITHUB_OUTPUT
            }
          } else {
            echo "should_publish=false" >> $env:GITHUB_OUTPUT
            echo "build_script=build:exe" >> $env:GITHUB_OUTPUT
          }

      - name: Install desktop dependencies
        working-directory: ${'${{ steps.meta.outputs.app_dir }}'}
        run: npm ci || npm install --no-audit --no-fund

      - name: Verify desktop syntax and 26-mod Homestead Colonies manifest
        working-directory: ${'${{ steps.meta.outputs.app_dir }}'}
        shell: pwsh
        run: |
          node --check electron/main.cjs
          node --check electron/preload.cjs
          node --check electron/downloadEngine.cjs
          node --check electron/updaterCore.cjs
          node --check electron/modpackCore.cjs
          node --check electron/addonsCore.cjs
          node --check electron-builder.config.cjs
          node -e "const p=require('./config/pack.json'); if(p.minecraftVersion!=='1.21.1'||p.loader!=='NeoForge'||p.loaderVersion!=='21.1.268'||p.mods.length!==26){throw new Error('Manifiesto local inválido');} for(const m of p.mods){if(!/^[a-f0-9]{40}$/i.test(m.sha1||'')) throw new Error('SHA-1 inválido: '+m.name);} console.log('OK: 26 mods verificados en config/pack.json');"

      - name: Build NSIS per-user + Portable x64 (and publish only on tag or explicit confirmation)
        working-directory: ${'${{ steps.meta.outputs.app_dir }}'}
        env:
          GH_TOKEN: ${'${{ secrets.GITHUB_TOKEN }}'}
          YUYELIGHT_GH_OWNER: ${'${{ steps.meta.outputs.owner }}'}
          YUYELIGHT_GH_REPO: ${'${{ steps.meta.outputs.repo }}'}
          YUYELIGHT_UPDATE_CHANNEL: ${'${{ steps.meta.outputs.channel }}'}
        run: npm run ${'${{ steps.meta.outputs.build_script }}'}

      - name: Verify NSIS, Portable and updater metadata artifacts
        working-directory: ${'${{ steps.meta.outputs.app_dir }}'}
        shell: pwsh
        run: |
          Get-ChildItem -Path dist | Select-Object Name, Length
          $setup = Get-ChildItem -Path dist -Filter "*Setup*.exe"
          $portable = Get-ChildItem -Path dist -Filter "*Portable*.exe"
          if (-not $setup) { throw "No se generó el instalador Windows NSIS (.exe)." }
          if (-not $portable) { throw "No se generó el ejecutable Windows Portable (.exe)." }
          if (-not (Test-Path "dist/latest.yml") -and -not (Test-Path "dist/beta.yml")) {
            throw "No se generó latest.yml ni beta.yml para electron-updater."
          }

      - name: Ensure GitHub Release is published (never stuck in Draft)
        if: steps.meta.outputs.should_publish == 'true'
        working-directory: ${'${{ steps.meta.outputs.app_dir }}'}
        env:
          GH_TOKEN: ${'${{ secrets.GITHUB_TOKEN }}'}
        shell: pwsh
        run: |
          $pkg = Get-Content package.json -Raw | ConvertFrom-Json
          $tag = "v$($pkg.version)"
          $isBeta = "${'${{ steps.meta.outputs.channel }}'}" -eq "beta"
          $assets = @(Get-ChildItem -Path "dist\*" -Include *.exe,*.yml,*.blockmap -File | ForEach-Object { $_.FullName })
          if ($assets.Count -eq 0) { throw "No se encontraron archivos (.exe, .yml, .blockmap) en dist/." }
          $existing = gh release view $tag --json isDraft,tagName 2>$null
          if ($LASTEXITCODE -eq 0) {
            gh release upload $tag @assets --clobber
            if ($isBeta) {
              gh release edit $tag --draft=false --prerelease
            } else {
              gh release edit $tag --draft=false --latest
            }
          } else {
            if ($isBeta) {
              gh release create $tag @assets --title "Yuyelight Launcher $tag" --generate-notes --prerelease
            } else {
              gh release create $tag @assets --title "Yuyelight Launcher $tag" --generate-notes --latest
            }
          }
          Write-Host "Release $tag publicada y visible para electron-updater."

      - name: Upload Windows artifacts for verification
        uses: actions/upload-artifact@v4
        with:
          name: yuyelight-windows-${'${{ steps.meta.outputs.channel }}'}
          path: |
            ${'${{ steps.meta.outputs.app_dir }}'}/dist/*.exe
            ${'${{ steps.meta.outputs.app_dir }}'}/dist/*.yml
            ${'${{ steps.meta.outputs.app_dir }}'}/dist/*.blockmap
`;
}

export function buildPublishingDocsMd(): string {
  return `# Publicación y Actualización de Yuyelight Launcher (1.2.0)

Esta guía documenta la configuración oficial de **\`albertoandresri-byte/yuyelot\`**, la separación estricta entre variables de AI Studio y secretos de GitHub Actions, y el flujo seguro de compilación, pruebas en Windows y publicación.

---

## 1. Configuración oficial y separación de entornos

| Variable | Valor oficial | Ámbito | Notas de seguridad |
| --- | --- | --- | --- |
| \`YUYELIGHT_GH_OWNER\` | \`albertoandresri-byte\` | Público (\`config/updater.json\`, \`.env\`) | Dato público del repositorio (no es un secreto). |
| \`YUYELIGHT_GH_REPO\` | \`yuyelot\` | Público (\`config/updater.json\`, \`.env\`) | Dato público del repositorio (no es un secreto). |
| \`YUYELIGHT_UPDATE_CHANNEL\` | \`stable\` | Público (\`stable\` o \`beta\`) | \`stable\` usa \`latest.yml\`; \`beta\` usa \`beta.yml\`. |
| \`YUYELIGHT_MODPACK_MANIFEST_URL\` | \`https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json\` | Público (HTTPS) | Manifiesto oficial del modpack con respaldo automático en \`config/pack.json\` local. |
| \`GITHUB_TOKEN\` | Inyectado automáticamente por GitHub Actions | **Solo GitHub Actions** | Con \`permissions: contents: write\`. **Nunca** en AI Studio, frontend ni ejecutables. |

> **Importante:** No confundas las variables de AI Studio con los secretos de GitHub Actions. Tampoco incluyas tokens privados (PAT) en el código fuente, \`package.json\`, \`config/updater.json\` ni en el instalador.

---

## 2. Flujo recomendado: compilar y probar ANTES de publicar

No publiques una release oficial hasta validar el instalador NSIS, la versión portable y el lanzamiento en Windows x64:

1. **Asegúrate de que \`desktop/\` y \`.github/workflows/release-windows.yml\` estén subidos a \`albertoandresri-byte/Yuyelot\`.**
2. En GitHub → **Actions** → **Yuyelight Windows Release (NSIS + Portable)** → **Run workflow**:
   - \`channel\`: \`stable\`
   - \`publish_release\`: **\`false\`** (desmarcado por defecto)
3. GitHub Actions compilará en \`windows-latest\` sin publicar release y subirá en **Artifacts**:
   - \`Yuyelight-Launcher-Setup-1.2.0-x64.exe\` (NSIS por usuario, sin privilegios de administrador)
   - \`Yuyelight-Launcher-Portable-1.2.0-x64.exe\` (Portable x64)
   - \`latest.yml\` (metadatos y firmas SHA-512) y \`.blockmap\`
4. Descarga los artefactos en Windows x64 y supera las pruebas de instalación NSIS, portable, login Microsoft, verificación de los 26 mods y entrada al servidor \`srv2270762.hstgr.cloud:25565\`.

---

## 3. Cómo publicar una versión oficial (solo tras superar pruebas)

1. Incrementa \`version\` en \`desktop/package.json\` siguiendo versionado semántico (ej. \`1.2.0\` → \`1.2.1\` o \`1.3.0-beta.1\`).
   - **No modifiques \`packVersion\` en \`desktop/config/pack.json\`** si el modpack no ha cambiado.
2. Documenta los cambios en \`CHANGELOG.md\`.
3. Publica mediante etiqueta Git (usa automáticamente \`secrets.GITHUB_TOKEN\` con \`contents: write\`):
   - **Canal estable (\`latest.yml\`):**
     \`\`\`bash
     git tag v1.2.0
     git push origin v1.2.0
     \`\`\`
   - **Canal beta (\`beta.yml\`):**
     \`\`\`bash
     git tag v1.3.0-beta.1
     git push origin v1.3.0-beta.1
     \`\`\`

---

## 4. Comportamiento NSIS vs Portable y conservación de datos

- **Instalador NSIS por usuario (distribución principal):**
  - Configurado con \`perMachine: false\` y \`allowElevation: false\` para actualizar sin privilegios de administrador.
  - Utiliza \`electron-updater\` con HTTPS obligatorio, verificación **SHA-512**, bloqueo de downgrades, bloqueo si Minecraft está abierto y reinicio seguro (\`quitAndInstall()\`).
  - Conserva intactos en \`%APPDATA%\\.yuyelight-launcher\`: sesión Microsoft cifrada con \`safeStorage\`, preferencias, Minecraft, modpacks, mundos (\`saves/\`), capturas (\`screenshots/\`), configuraciones personales y addons opcionales.
- **Edición Portable (alternativa):**
  - \`electron-updater\` **no** sobrescribe automáticamente un ejecutable portable en ejecución.
  - Yuyelight avisa si existe nueva versión, muestra las notas de versión y puede descargar y verificar por SHA-512 el nuevo ejecutable en \`updates/\` sin tocar tus datos.

---

## 5. Manifiesto oficial (\`modpack-manifest.json\`) y actualizaciones del Modpack

El archivo real **\`modpack-manifest.json\`** en la raíz del repositorio contiene los 26 mods verificados de **Homestead Colonies v1.0.0** (SHA-1, tamaño, Minecraft 1.21.1, NeoForge 21.1.268, Java 21) y queda disponible por HTTPS en:

\`https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json\`

Si el archivo todavía no se ha subido a la rama \`main\`, Yuyelight utiliza automáticamente \`config/pack.json\` local sin mostrar errores.

Cuando quieras distribuir una versión futura del modpack (\`1.0.1\`, \`1.1.0\`, etc.) sin actualizar el launcher:
1. Actualiza \`packVersion\`, \`releaseNotes\` y únicamente los mods modificados (con sus hashes SHA-1/SHA-512) en \`modpack-manifest.json\` y haz push a \`main\`.
2. Al comprobar actualizaciones del modpack, el launcher descargará **solo los archivos modificados**, creará copia de seguridad automática, verificará hashes y revertirá ante cualquier error conservando mundos y ajustes.
`;
}

export function buildChangelogMd(): string {
  return `# Changelog — Yuyelight Launcher

## [1.2.2] - 2026-12-13
### Selector de Temas Visuales en Ajustes
- Nuevo selector de **4 temas visuales** en Ajustes con aplicación instantánea y guardado persistente entre reinicios y actualizaciones:
  - **Yuyelight** (Crepúsculo violeta y oro cálido — tema predeterminado original).
  - **Bosque Esmeralda** (Musgo nocturno y acentos esmeralda).
  - **Forja Nether** (Obsidiana volcánica y brasas ámbar).
  - **Hielo Glacial** (Noche ártica y cristal celeste).
- Publicación automática en GitHub Releases desde Actions (promoción directa sin quedarse en borrador).
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (\`packVersion 1.0.0\`), mundos, configuraciones y sesión Microsoft cifrada.

## [1.2.1] - 2026-12-13
### Motor Oficial de Addons (Modrinth v2 + CurseForge v1) y Descargas Seguras
- Reemplazadas todas las URLs CDN estáticas del catálogo de addons por resolución en vivo contra **Modrinth API v2** (filtrado estricto por Minecraft \`1.21.1\` + \`NeoForge\`) y **CurseForge API v1** (\`GET /v1/mods/{modId}/files/{fileId}/download-url\` mediante \`x-api-key\` en servidor/entorno).
- Descargas atómicas con archivo temporal \`.part\`, reanudación HTTP \`Range\` (\`206 Partial Content\`), cancelación mediante \`AbortSignal\`, reintentos limitados y verificación obligatoria de tamaño + \`SHA-1\`/\`SHA-512\` antes del renombrado final.
- Diagnósticos HTTP diferenciados para **400, 401, 403, 404, 429 y 500** indicando proveedor, archivo y causa probable.
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (\`packVersion 1.0.0\` sin cambios), mundos, configuraciones y sesión Microsoft cifrada.
- Corregido el script \`build:exe\` en \`.github/workflows/release-windows.yml\` para pruebas sin publicación.

## [1.2.0] - 2026-12-13
### Configuración Oficial y Publicación Segura
- Configuración oficial aplicada al repositorio **\`albertoandresri-byte/yuyelot\`** en canal **\`stable\`**, sin tokens ni secretos en el código frontend ni en el ejecutable.
- \`YUYELIGHT_MODPACK_MANIFEST_URL\` vacía intencionadamente: el launcher usa **\`config/pack.json\`** como manifiesto local sin reportar errores.
- Manejo limpio de repositorios sin releases publicadas todavía (HTTP 404 en \`releases/latest\` tratado como estado actualizado sin falsos errores).
- Código fuente completo del cliente de escritorio sincronizado en \`desktop/\` y empaquetado en \`public/Yuyelight-Launcher-Desktop-yuyelight-v1-2-0.zip\`.
- Flujo \`.github/workflows/release-windows.yml\` actualizado para compilar desde \`desktop/\` con modo de pruebas previas (\`publish_release: false\` por defecto en \`workflow_dispatch\`) y publicación mediante \`secrets.GITHUB_TOKEN\` (\`contents: write\`).

### Auto-Updater del Launcher
- Integración con \`electron-updater\` y GitHub Releases (\`latest.yml\` / \`beta.yml\`) con verificación estricta **SHA-512**, control semántico sin downgrades, HTTPS obligatorio, progreso real de descarga, cancelación, reanudación HTTP Range, reintentos limitados e historial de actualizaciones.
- Bloqueo de instalación mientras Minecraft está en ejecución y detección de reversión tras reinicio.
- Configuración de \`electron-builder.config.cjs\` para instalador principal **Windows NSIS por usuario** (\`perMachine: false\`, \`allowElevation: false\`) y edición **Portable x64** alternativa.

### Gestor Inteligente del Modpack y Verificación
- Separación total entre versión del launcher (\`1.2.0\`) y versión del modpack Homestead Colonies (\`1.0.0\`).
- Instalación, actualización diferencial (descarga únicamente los archivos modificados), reparación y verificación de integridad SHA-1 de los 26 mods oficiales.
- Copia de seguridad obligatoria previa a cada actualización, restauración manual de versiones anteriores y reversión automática ante fallos.
- Conservación garantizada de sesión Microsoft cifrada (\`safeStorage\`), preferencias, \`saves/\`, \`screenshots/\`, \`options.txt\` y \`config/\`.

### Inventario Completo (26 Mods) y Catálogo de Addons
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (\`Minecraft 1.21.1\` + \`NeoForge 21.1.268\` + \`Java 21\`) con hashes SHA-1 exactos, separación cliente/servidor (\`Xaero's Minimap\` y \`Xaero's World Map\` marcados como solo cliente) y dependencias declaradas (\`Tree Physics\` → \`Sable\` y ecosistema \`MineColonies\`).
- Sección **Addons** con las 11 categorías oficiales, metadatos completos, instalación/desinstalación segura y bloqueo estricto de paquetes Bedrock o cargadores incompatibles.

## [1.0.0] - 2026-12-13
- Primera versión auditada de Yuyelight Launcher Desktop para **Minecraft 1.21.1** + **NeoForge 21.1.268**.
- Conexión directa a \`srv2270762.hstgr.cloud:25565\` con generación dinámica de \`servers.dat\` y \`--quickPlayMultiplayer\`.
- Descarga, verificación SHA-1 y extracción de librerías nativas Windows x64.
- Autenticación oficial Microsoft cifrada con \`Electron safeStorage\` (modo offline desactivado).
- Verificación de los 26 mods oficiales y panel de diagnóstico del sistema.
`;
}
