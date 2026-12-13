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
        description: 'Canal de publicación (stable o beta)'
        required: true
        default: 'stable'
        type: choice
        options:
          - stable
          - beta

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
          cache: 'npm'

      - name: Install dependencies
        run: npm ci || npm install --no-audit --no-fund

      - name: Resolve GitHub owner, repo and channel
        id: meta
        shell: pwsh
        run: |
          $parts = "$env:GITHUB_REPOSITORY".Split("/")
          echo "owner=$($parts[0])" >> $env:GITHUB_OUTPUT
          echo "repo=$($parts[1])" >> $env:GITHUB_OUTPUT
          $isBeta = ($env:GITHUB_REF_NAME -match "-beta|-rc|-alpha") -or ("${'${{ inputs.channel }}'}" -eq "beta")
          if ($isBeta) {
            echo "channel=beta" >> $env:GITHUB_OUTPUT
            echo "publish_script=publish:beta" >> $env:GITHUB_OUTPUT
          } else {
            echo "channel=stable" >> $env:GITHUB_OUTPUT
            echo "publish_script=publish:stable" >> $env:GITHUB_OUTPUT
          }

      - name: Build NSIS per-user + Portable x64 and publish to GitHub Releases
        env:
          GH_TOKEN: ${'${{ secrets.GITHUB_TOKEN }}'}
          YUYELIGHT_GH_OWNER: ${'${{ steps.meta.outputs.owner }}'}
          YUYELIGHT_GH_REPO: ${'${{ steps.meta.outputs.repo }}'}
          YUYELIGHT_UPDATE_CHANNEL: ${'${{ steps.meta.outputs.channel }}'}
        run: npm run ${'${{ steps.meta.outputs.publish_script }}'}

      - name: Verify latest.yml / beta.yml and SHA-512 artifacts
        shell: pwsh
        run: |
          Get-ChildItem -Path dist | Select-Object Name, Length
          if (-not (Test-Path "dist/latest.yml") -and -not (Test-Path "dist/beta.yml")) {
            throw "No se generó latest.yml ni beta.yml para electron-updater."
          }

      - name: Upload build artifacts backup
        uses: actions/upload-artifact@v4
        with:
          name: yuyelight-windows-${'${{ steps.meta.outputs.channel }}'}
          path: |
            dist/*.exe
            dist/*.yml
            dist/*.blockmap
`;
}

export function buildPublishingDocsMd(): string {
  return `# Publicación y Actualización de Yuyelight Launcher (1.2.0)

Esta guía documenta las variables, secretos y pasos necesarios para publicar nuevas versiones del **launcher** y del **modpack Homestead Colonies** de forma completamente independiente.

---

## 1. Datos que debe configurar el administrador

Por seguridad, el código fuente **no incluye ningún repositorio inventado ni tokens de publicación**. Antes de activar las actualizaciones automáticas en GitHub Releases, define:

| Variable / Secreto | Dónde se configura | Ejemplo / Descripción |
| --- | --- | --- |
| \`YUYELIGHT_GH_OWNER\` | \`config/updater.json\`, \`.env\` o variables de compilación | Usuario u organización de GitHub propietaria del repositorio (ej. \`tu-organizacion\`). |
| \`YUYELIGHT_GH_REPO\` | \`config/updater.json\`, \`.env\` o variables de compilación | Nombre exacto del repositorio donde se publican las GitHub Releases (ej. \`yuyelight-launcher\`). |
| \`GH_TOKEN\` / \`GITHUB_TOKEN\` | **GitHub Actions Secrets** (nunca en el código) | Token con permiso \`contents: write\`. GitHub Actions proporciona \`secrets.GITHUB_TOKEN\` automáticamente. |
| \`YUYELIGHT_UPDATE_CHANNEL\` | Opcional (\`stable\` o \`beta\`) | Selecciona el canal por defecto (\`latest.yml\` para \`stable\`, \`beta.yml\` para \`beta\`). |
| \`YUYELIGHT_MODPACK_MANIFEST_URL\` | Opcional en \`config/updater.json\` | URL HTTPS de un archivo \`modpack-manifest.json\` para actualizaciones independientes del modpack. |

> **Importante:** Nunca escribas \`GH_TOKEN\` ni ningún PAT de GitHub en \`package.json\`, \`config/updater.json\` ni en commits del repositorio.

---

## 2. Cómo publicar una nueva versión del Launcher (NSIS + Portable)

1. Incrementa \`version\` en \`package.json\` siguiendo versionado semántico (ej. \`1.2.0\` → \`1.2.1\` o \`1.3.0-beta.1\`).
   - **No modifiques \`packVersion\` en \`config/pack.json\`** si el modpack no ha cambiado.
2. Documenta los cambios en \`CHANGELOG.md\`.
3. Crea y sube una etiqueta Git:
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
4. El flujo \`.github/workflows/release-windows.yml\` ejecutará en \`windows-latest\`:
   - Instalador principal **Windows NSIS por usuario** (\`perMachine: false\`, \`allowElevation: false\`), que permite actualizaciones sin privilegios de administrador.
   - Distribución alternativa **Windows Portable x64** (\`Yuyelight-Launcher-Portable-<version>-x64.exe\`).
   - Metadatos \`latest.yml\` (o \`beta.yml\`) con firmas **SHA-512** y \`.blockmap\` para descargas diferenciales.

---

## 3. Comportamiento NSIS vs Portable

- **Instalador NSIS (distribución principal recomendada):**
  - Utiliza \`electron-updater\` con comprobación de versión semántica (sin downgrades), descarga HTTPS con progreso real, verificación SHA-512, bloqueo si Minecraft está en ejecución y reinicio seguro mediante \`quitAndInstall()\`.
  - Conserva intactas las carpetas de usuario en \`%APPDATA%\\.yuyelight-launcher\`: sesión cifrada de Microsoft (\`safeStorage\`), preferencias, Minecraft, modpacks, mundos (\`saves/\`), capturas (\`screenshots/\`), configuraciones personales y addons opcionales.
- **Edición Portable (distribución alternativa):**
  - \`electron-updater\` **no** sobrescribe automáticamente un ejecutable portable en ejecución.
  - Cuando detecta una versión nueva, Yuyelight avisa al usuario, muestra las notas de versión y puede descargar y verificar por SHA-512 el nuevo ejecutable en la carpeta \`updates/\` para sustituirlo manualmente sin perder ningún dato de \`%APPDATA%\\.yuyelight-launcher\`.

---

## 4. Actualización independiente del Modpack Homestead Colonies

La versión del modpack (\`packVersion\`, actualmente \`1.0.0\`) está desacoplada de la versión del launcher (\`1.2.0\`).

Para publicar una actualización del modpack sin obligar a reinstalar el launcher:

1. Genera un archivo JSON (\`modpack-manifest.json\`) servido por **HTTPS** (por ejemplo, adjunto en una GitHub Release o en tu CDN estático) con los campos \`packVersion\`, \`minecraftVersion\`, \`loader\`, \`loaderVersion\` y el array \`mods\` (cada mod con \`id\`, \`name\`, \`fileName\`, \`version\`, \`sizeBytes\`, \`sha1\`, \`downloadUrl\`, \`side\`, \`isDependency\`, \`dependencies\`).
2. Configura \`YUYELIGHT_MODPACK_MANIFEST_URL\` en \`config/updater.json\`.
3. Al comprobar actualizaciones desde la pestaña **Modpack**, el launcher:
   - Calcula las diferencias exactas (mods añadidos, actualizados, eliminados y dependencias afectadas).
   - Muestra el tamaño real de la descarga diferencial.
   - Crea automáticamente una copia de seguridad en \`%APPDATA%\\.yuyelight-launcher\\backups\\\`.
   - Descarga **únicamente los archivos nuevos o modificados** y verifica cada archivo por tamaño y hash SHA-1/SHA-512.
   - Si ocurre cualquier error, revierte automáticamente a la copia anterior.
   - Conserva en todo momento \`saves/\`, \`screenshots/\`, \`options.txt\`, \`config/\` y los addons opcionales del jugador.
`;
}

export function buildChangelogMd(): string {
  return `# Changelog — Yuyelight Launcher

## [1.2.0] - 2026-12-13
### Auto-Updater del Launcher
- Integración con \`electron-updater\` y GitHub Releases (\`latest.yml\` / \`beta.yml\`) con verificación estricta **SHA-512**, control semántico sin downgrades, HTTPS obligatorio, progreso real de descarga, cancelación, reanudación HTTP Range, reintentos limitados e historial de actualizaciones.
- Bloqueo de instalación mientras Minecraft está en ejecución y detección de reversión tras reinicio.
- Configuración de \`electron-builder.config.cjs\` para instalador principal **Windows NSIS por usuario** (\`perMachine: false\`, \`allowElevation: false\`) y edición **Portable x64** alternativa con comportamiento transparente.
- Flujo de publicación automatizado en \`.github/workflows/release-windows.yml\` sin secretos ni repositorios hardcodeados.

### Actualizador Independiente del Modpack
- Separación total entre versión del launcher (\`1.2.0\`) y versión del modpack Homestead Colonies (\`1.0.0\`).
- Cálculo diferencial de mods (descarga únicamente los archivos modificados), vista de dependencias afectadas y tamaño de descarga.
- Copia de seguridad obligatoria previa a cada actualización, restauración manual de versiones anteriores y reversión automática ante fallos de integridad o descarga.
- Conservación garantizada de sesión Microsoft cifrada (\`safeStorage\`), preferencias, \`saves/\`, \`screenshots/\`, \`options.txt\` y \`config/\`.

### Inventario Completo (26 Mods) y Nueva Sección Addons
- Conservación íntegra de los **26 mods oficiales** de Homestead Colonies (\`Minecraft 1.21.1\` + \`NeoForge 21.1.268\`) con sus hashes SHA-1 exactos, separación cliente/servidor (\`Xaero's Minimap\` y \`Xaero's World Map\` marcados como solo cliente) y dependencias declaradas (incluyendo \`Tree Physics\` → \`Sable\` y el ecosistema \`MineColonies\`).
- Nueva pestaña **Addons** con las 11 categorías oficiales (\`Construcción\`, \`Decoración\`, \`Agricultura\`, \`Animales\`, \`Exploración\`, \`Mapas\`, \`Física\`, \`Rendimiento\`, \`Interfaz\`, \`MineColonies\`, \`Calidad de vida\`), filtro por categoría, instalación/desinstalación segura y bloqueo estricto de paquetes incompatibles (Bedrock \`.mcaddon\`/\`.mcpack\`/\`.mcworld\`, cargadores o versiones distintas).

## [1.0.0] - 2026-12-13
- Primera versión auditada de Yuyelight Launcher Desktop para **Minecraft 1.21.1** + **NeoForge 21.1.268**.
- Conexión directa a \`srv2270762.hstgr.cloud:25565\` con generación dinámica de \`servers.dat\` y \`--quickPlayMultiplayer\`.
- Descarga, verificación SHA-1 y extracción de librerías nativas Windows x64.
- Autenticación oficial Microsoft cifrada con \`Electron safeStorage\` (modo offline desactivado).
- Verificación de los 26 mods oficiales y panel de diagnóstico del sistema.
`;
}
