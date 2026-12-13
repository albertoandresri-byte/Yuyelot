import JSZip from 'jszip';
import type { AddonEntry, ServerConfig, TargetOS } from '../types/launcher';
import { categoryFolder, formatBytes, getAddonBlob } from './addonStore';
import { buildMinecraftServersDat } from './nbtServersDat';

export interface PackProgressCallback {
  (update: {
    stage: string;
    currentFile: string;
    percent: number;
    completedFiles: number;
    totalFiles: number;
  }): void;
}

const ATTACHED_OPTIONS_URL = '/assets/aistudio/options_09026457.txt';

function sanitizeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'minecraft-server'
  );
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function getFullServerAddress(config: ServerConfig): string {
  const port = config.serverPort || (config.edition === 'bedrock' ? '19132' : '25565');
  return `${config.serverIp}:${port}`;
}

function getLoaderVersionId(config: ServerConfig): string {
  if (config.loader === 'NeoForge' && config.loaderVersion) {
    return `neoforge-${config.loaderVersion}`;
  }
  if (config.loader === 'Fabric' && config.loaderVersion) {
    return `fabric-loader-${config.loaderVersion}-${config.minecraftVersion}`;
  }
  if (config.loader === 'Forge' && config.loaderVersion) {
    return `${config.minecraftVersion}-forge-${config.loaderVersion}`;
  }
  return config.minecraftVersion;
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function fetchBundledOptionsTxt(): Promise<string | null> {
  try {
    const res = await fetch(ATTACHED_OPTIONS_URL);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export function generateWindowsInstallerBat(config: ServerConfig, addons: AddonEntry[]): string {
  const slug = sanitizeSlug(config.serverName);
  const urlAddons = addons.filter((a) => a.sourceType === 'url' && a.downloadUrl);
  const fullAddress = getFullServerAddress(config);
  const loaderId = getLoaderVersionId(config);
  const serversDatBase64 = uint8ToBase64(
    buildMinecraftServersDat(config.serverName, fullAddress)
  );

  if (config.edition === 'bedrock') {
    const urlDownloads = urlAddons
      .map(
        (a) =>
          `echo Descargando ${a.fileName}...\r\ncurl.exe -L -f --retry 3 -sS "${a.downloadUrl}" -o "%~dp0${categoryFolder(a.category, 'bedrock')}\\${a.fileName}"`
      )
      .join('\r\n');

    return [
      '@echo off',
      'chcp 65001 >nul',
      `title Lanzador - ${config.serverName}`,
      'echo ============================================================',
      `echo   ${config.serverName} - Lanzador Bedrock`,
      `echo   Minecraft ${config.minecraftVersion} ^| Pack v${config.packVersion}`,
      `echo   Servidor: ${fullAddress}`,
      'echo ============================================================',
      'echo.',
      urlDownloads ? `${urlDownloads}\r\necho.` : '',
      'echo Importando archivos .mcaddon y .mcpack en Minecraft Bedrock...',
      'for %%F in ("%~dp0addons\\*.mcaddon" "%~dp0addons\\*.mcpack" "%~dp0resource_packs\\*.mcpack") do (',
      '  if exist "%%~fF" (',
      '    echo   - Importando %%~nxF',
      '    start "" "%%~fF"',
      '    timeout /t 2 /nobreak >nul',
      '  )',
      ')',
      'echo.',
      'echo Abriendo Minecraft y añadiendo el servidor...',
      `start "" "minecraft://?addExternalServer=${encodeURIComponent(config.serverName)}|${config.serverIp}:${config.serverPort || '19132'}"`,
      'pause',
    ]
      .filter(Boolean)
      .join('\r\n');
  }

  const downloadCommands = urlAddons
    .map((a, idx) => {
      const folder = categoryFolder(a.category, 'java');
      const safeName = a.name.replace(/[&|<>^%]/g, '');
      return [
        `if not exist "%INSTANCE_DIR%\\${folder}\\${a.fileName}" (`,
        `  echo   [${idx + 1}/${urlAddons.length}] Descargando ${safeName} (${a.fileName})...`,
        `  if not exist "%INSTANCE_DIR%\\${folder}" mkdir "%INSTANCE_DIR%\\${folder}"`,
        `  curl.exe -L -f --retry 3 --progress-bar "${a.downloadUrl}" -o "%INSTANCE_DIR%\\${folder}\\${a.fileName}"`,
        `  if errorlevel 1 echo   [AVISO] No se pudo descargar ${a.fileName}`,
        `) else (`,
        `  echo   [${idx + 1}/${urlAddons.length}] Ya instalado: ${safeName}`,
        `)`,
      ].join('\r\n');
    })
    .join('\r\n');

  const neoForgeInstallBlock =
    config.loader === 'NeoForge' && config.loaderVersion
      ? [
          `set "LOADER_ID=${loaderId}"`,
          `set "NEOFORGE_VER=${config.loaderVersion}"`,
          `set "NEOFORGE_URL=https://maven.neoforged.net/releases/net/neoforged/neoforge/%NEOFORGE_VER%/neoforge-%NEOFORGE_VER%-installer.jar"`,
          'if not exist "%MC_DIR%\\versions\\%LOADER_ID%\\%LOADER_ID%.json" (',
          '  echo.',
          '  echo [1/4] Instalando NeoForge %NEOFORGE_VER% para Minecraft ' +
            config.minecraftVersion +
            '...',
          '  set "JAVA_BIN=java"',
          '  where java >nul 2>&1 || (',
          '    for %%J in ("%LOCALAPPDATA%\\Packages\\Microsoft.4297127D64EC6_8wekyb3d8bbwe\\LocalCache\\Local\\runtime\\java-runtime-delta\\windows-x64\\java-runtime-delta\\bin\\java.exe" "%ProgramFiles(x86)%\\Minecraft Launcher\\runtime\\java-runtime-delta\\windows-x64\\java-runtime-delta\\bin\\java.exe" "%LOCALAPPDATA%\\Programs\\Adoptium\\jdk-21\\bin\\java.exe") do (',
          '      if exist %%J set "JAVA_BIN=%%~J"',
          '    )',
          '  )',
          '  if not exist "%INSTANCE_DIR%\\tmp" mkdir "%INSTANCE_DIR%\\tmp"',
          '  curl.exe -L -f --retry 3 --progress-bar "%NEOFORGE_URL%" -o "%INSTANCE_DIR%\\tmp\\neoforge-installer.jar"',
          '  echo   Ejecutando instalador oficial de NeoForge...',
          '  "%JAVA_BIN%" -jar "%INSTANCE_DIR%\\tmp\\neoforge-installer.jar" --installClient "%MC_DIR%"',
          '  if errorlevel 1 (',
          '    echo   [AVISO] No se pudo ejecutar Java automaticamente.',
          '    echo   Instala Java 21 desde https://adoptium.net y vuelve a ejecutar este lanzador.',
          '  )',
          ') else (',
          '  echo [1/4] NeoForge %NEOFORGE_VER% ya esta instalado.',
          ')',
        ].join('\r\n')
      : [
          `set "LOADER_ID=${loaderId}"`,
          `echo [1/4] Usando perfil ${config.loader} ${config.loaderVersion || config.minecraftVersion}.`,
        ].join('\r\n');

  const safeProfileName = config.serverName.replace(/'/g, "''");

  return [
    '@echo off',
    'setlocal EnableDelayedExpansion',
    'chcp 65001 >nul',
    `title Lanzador - ${config.serverName} (${fullAddress})`,
    'set "MC_DIR=%APPDATA%\\.minecraft"',
    `set "INSTANCE_DIR=%MC_DIR%\\instances\\${slug}"`,
    'echo ============================================================',
    `echo   ${config.serverName} - Lanzador Automatico`,
    `echo   Minecraft ${config.minecraftVersion} ^| ${config.loader} ${config.loaderVersion}`,
    `echo   Servidor: ${fullAddress} ^| RAM: ${config.recommendedRamGb} GB`,
    'echo ============================================================',
    'echo.',
    'if not exist "%MC_DIR%" mkdir "%MC_DIR%"',
    'if not exist "%INSTANCE_DIR%" mkdir "%INSTANCE_DIR%"',
    'if not exist "%INSTANCE_DIR%\\mods" mkdir "%INSTANCE_DIR%\\mods"',
    '',
    neoForgeInstallBlock,
    '',
    'echo.',
    `echo [2/4] Sincronizando ${urlAddons.length} mods del servidor en %INSTANCE_DIR%\\mods...`,
    downloadCommands || 'echo   No hay descargas externas configuradas.',
    '',
    'for %%D in (mods resourcepacks shaderpacks config) do (',
    '  if exist "%~dp0%%D" (',
    '    if not exist "%INSTANCE_DIR%\\%%D" mkdir "%INSTANCE_DIR%\\%%D"',
    '    xcopy /E /Y /I "%~dp0%%D\\*" "%INSTANCE_DIR%\\%%D\\" >nul 2>&1',
    '  )',
    ')',
    'if exist "%~dp0options.txt" if not exist "%INSTANCE_DIR%\\options.txt" copy /Y "%~dp0options.txt" "%INSTANCE_DIR%\\options.txt" >nul',
    '',
    'echo.',
    `echo [3/4] Configurando servidor ${fullAddress} y perfil en Minecraft Launcher...`,
    'if exist "%~dp0servers.dat" (',
    '  copy /Y "%~dp0servers.dat" "%INSTANCE_DIR%\\servers.dat" >nul',
    ') else (',
    `  powershell -NoProfile -ExecutionPolicy Bypass -Command "[IO.File]::WriteAllBytes('%INSTANCE_DIR%\\servers.dat', [Convert]::FromBase64String('${serversDatBase64}'))"`,
    ')',
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Join-Path $env:APPDATA '.minecraft\\launcher_profiles.json'; if (Test-Path $p) { $j = Get-Content $p -Raw | ConvertFrom-Json } else { $j = [PSCustomObject]@{ profiles = [PSCustomObject]@{}; version = 3 } }; if (-not $j.profiles) { $j | Add-Member -NotePropertyName profiles -NotePropertyValue ([PSCustomObject]@{}) -Force }; $prof = [PSCustomObject]@{ name = '${safeProfileName}'; type = 'custom'; created = (Get-Date).ToString('o'); lastUsed = (Get-Date).ToString('o'); lastVersionId = '${loaderId}'; gameDir = '%INSTANCE_DIR%'; javaArgs = '-Xmx${config.recommendedRamGb}G -XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M'; icon = 'Grass' }; $j.profiles | Add-Member -NotePropertyName '${slug}' -NotePropertyValue $prof -Force; $j | ConvertTo-Json -Depth 12 | Set-Content -Path $p -Encoding UTF8"`,
    '',
    'echo.',
    'echo [4/4] Abriendo Minecraft Launcher...',
    'set "LAUNCHED=0"',
    'if exist "%ProgramFiles(x86)%\\Minecraft Launcher\\MinecraftLauncher.exe" (',
    '  start "" "%ProgramFiles(x86)%\\Minecraft Launcher\\MinecraftLauncher.exe"',
    '  set "LAUNCHED=1"',
    ')',
    'if "!LAUNCHED!"=="0" if exist "%ProgramFiles%\\Minecraft Launcher\\MinecraftLauncher.exe" (',
    '  start "" "%ProgramFiles%\\Minecraft Launcher\\MinecraftLauncher.exe"',
    '  set "LAUNCHED=1"',
    ')',
    'if "!LAUNCHED!"=="0" (',
    '  start "" explorer.exe "shell:AppsFolder\\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft"',
    ')',
    'echo.',
    'echo ============================================================',
    `echo   LISTO PARA JUGAR EN ${config.serverName.toUpperCase()}`,
    `echo   1. Selecciona el perfil "${config.serverName}" en Minecraft Launcher`,
    'echo   2. Pulsa JUGAR',
    `echo   3. Entra en Multijugador -> "${config.serverName}" (${fullAddress})`,
    'echo ============================================================',
    'timeout /t 8 >nul',
  ].join('\r\n');
}

export function generateUnixInstallerSh(config: ServerConfig, addons: AddonEntry[]): string {
  const slug = sanitizeSlug(config.serverName);
  const urlAddons = addons.filter((a) => a.sourceType === 'url' && a.downloadUrl);
  const fullAddress = getFullServerAddress(config);
  const loaderId = getLoaderVersionId(config);
  const serversDatBase64 = uint8ToBase64(
    buildMinecraftServersDat(config.serverName, fullAddress)
  );

  const downloadLines = urlAddons
    .map((a, idx) => {
      const folder = categoryFolder(a.category, config.edition);
      return [
        `if [ ! -f "$INSTANCE_DIR/${folder}/${a.fileName}" ]; then`,
        `  mkdir -p "$INSTANCE_DIR/${folder}"`,
        `  echo "  [${idx + 1}/${urlAddons.length}] Descargando ${a.name}..."`,
        `  curl -L -f --retry 3 -sS "${a.downloadUrl}" -o "$INSTANCE_DIR/${folder}/${a.fileName}"`,
        `else`,
        `  echo "  [${idx + 1}/${urlAddons.length}] Ya instalado: ${a.name}"`,
        `fi`,
      ].join('\n');
    })
    .join('\n');

  const neoForgeBlock =
    config.loader === 'NeoForge' && config.loaderVersion
      ? [
          `LOADER_ID="${loaderId}"`,
          `NEOFORGE_URL="https://maven.neoforged.net/releases/net/neoforged/neoforge/${config.loaderVersion}/neoforge-${config.loaderVersion}-installer.jar"`,
          'if [ ! -f "$MC_DIR/versions/$LOADER_ID/$LOADER_ID.json" ]; then',
          `  echo "[1/4] Instalando NeoForge ${config.loaderVersion}..."`,
          '  mkdir -p "$INSTANCE_DIR/tmp"',
          '  curl -L -f --retry 3 -sS "$NEOFORGE_URL" -o "$INSTANCE_DIR/tmp/neoforge-installer.jar"',
          '  java -jar "$INSTANCE_DIR/tmp/neoforge-installer.jar" --installClient "$MC_DIR"',
          'else',
          `  echo "[1/4] NeoForge ${config.loaderVersion} ya instalado."`,
          'fi',
        ].join('\n')
      : `LOADER_ID="${loaderId}"`;

  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'if [[ "$OSTYPE" == "darwin"* ]]; then',
    '  MC_DIR="$HOME/Library/Application Support/minecraft"',
    'else',
    '  MC_DIR="$HOME/.minecraft"',
    'fi',
    `INSTANCE_DIR="$MC_DIR/instances/${slug}"`,
    'mkdir -p "$MC_DIR" "$INSTANCE_DIR/mods"',
    '',
    'echo "============================================================"',
    `echo "  ${config.serverName} — Lanzador Automatico"`,
    `echo "  Minecraft ${config.minecraftVersion} (${config.loader} ${config.loaderVersion})"`,
    `echo "  Servidor: ${fullAddress}"`,
    'echo "============================================================"',
    '',
    neoForgeBlock,
    '',
    `echo "[2/4] Sincronizando ${urlAddons.length} mods..."`,
    downloadLines || 'echo "Sin descargas externas."',
    '',
    'for folder in mods resourcepacks shaderpacks config; do',
    '  if [ -d "$SCRIPT_DIR/$folder" ]; then',
    '    mkdir -p "$INSTANCE_DIR/$folder"',
    '    cp -R "$SCRIPT_DIR/$folder/." "$INSTANCE_DIR/$folder/"',
    '  fi',
    'done',
    '[ -f "$SCRIPT_DIR/options.txt" ] && [ ! -f "$INSTANCE_DIR/options.txt" ] && cp "$SCRIPT_DIR/options.txt" "$INSTANCE_DIR/options.txt"',
    '',
    `echo "[3/4] Añadiendo servidor ${fullAddress} y perfil en Minecraft Launcher..."`,
    'if [ -f "$SCRIPT_DIR/servers.dat" ]; then',
    '  cp "$SCRIPT_DIR/servers.dat" "$INSTANCE_DIR/servers.dat"',
    'else',
    `  printf '%s' '${serversDatBase64}' | base64 --decode > "$INSTANCE_DIR/servers.dat" 2>/dev/null || printf '%s' '${serversDatBase64}' | base64 -D > "$INSTANCE_DIR/servers.dat"`,
    'fi',
    '',
    'if command -v python3 >/dev/null 2>&1; then',
    `MC_DIR="$MC_DIR" INSTANCE_DIR="$INSTANCE_DIR" LOADER_ID="$LOADER_ID" python3 - <<'PY'`,
    'import json, os, datetime',
    'p = os.path.join(os.environ["MC_DIR"], "launcher_profiles.json")',
    'data = json.load(open(p)) if os.path.exists(p) else {"profiles": {}, "version": 3}',
    'now = datetime.datetime.utcnow().isoformat() + "Z"',
    `data.setdefault("profiles", {})["${slug}"] = {`,
    `    "name": ${JSON.stringify(config.serverName)},`,
    '    "type": "custom",',
    '    "created": now,',
    '    "lastUsed": now,',
    '    "lastVersionId": os.environ["LOADER_ID"],',
    '    "gameDir": os.environ["INSTANCE_DIR"],',
    `    "javaArgs": "-Xmx${config.recommendedRamGb}G -XX:+UnlockExperimentalVMOptions -XX:+UseG1GC",`,
    '    "icon": "Grass"',
    '}',
    'json.dump(data, open(p, "w"), indent=2)',
    'PY',
    'fi',
    '',
    'echo "[4/4] Abriendo Minecraft Launcher..."',
    'if [[ "$OSTYPE" == "darwin"* ]]; then',
    '  open -a "Minecraft" || true',
    'elif command -v minecraft-launcher >/dev/null 2>&1; then',
    '  minecraft-launcher &',
    'fi',
    `echo "Listo. Selecciona el perfil '${config.serverName}' y entra a ${fullAddress}."`,
  ].join('\n');
}

function generateReadmeTxt(config: ServerConfig, addons: AddonEntry[]): string {
  const fullAddress = getFullServerAddress(config);
  const list = addons
    .map(
      (a, i) =>
        `${String(i + 1).padStart(2, '0')}. ${a.name} (${a.fileName}) - v${a.version}${
          a.downloadUrl ? `\n    ${a.downloadUrl}` : ''
        }`
    )
    .join('\n');

  return [
    `${config.serverName} — Lanzador e Instalador Oficial (Pack v${config.packVersion})`,
    '='.repeat(68),
    '',
    `Servidor IP:    ${fullAddress}`,
    `Edición:        ${config.edition === 'java' ? 'Minecraft Java Edition' : 'Minecraft Bedrock Edition'}`,
    `Versión:        ${config.minecraftVersion}`,
    `Cargador:       ${config.loader} ${config.loaderVersion}`,
    `RAM asignada:   ${config.recommendedRamGb} GB`,
    '',
    'COMO JUGAR EN 1 CLIC (WINDOWS)',
    '------------------------------',
    '1. Descomprime este archivo ZIP en una carpeta.',
    `2. Haz doble clic en "Jugar-${sanitizeSlug(config.serverName)}.bat".`,
    '   El lanzador hará todo automáticamente:',
    `   - Instala ${config.loader} ${config.loaderVersion} si aún no lo tienes`,
    `   - Descarga los ${addons.length} mods exactos del servidor en una instancia limpia`,
    `   - Añade el servidor "${config.serverName}" (${fullAddress}) a tu lista de Multijugador`,
    `   - Crea el perfil "${config.serverName}" y abre Minecraft Launcher`,
    '3. Pulsa JUGAR en Minecraft Launcher y entra directo al servidor.',
    '',
    'ALTERNATIVA: CURSEFORGE / PRISM LAUNCHER',
    '----------------------------------------',
    'También puedes descargar el paquete CurseForge (.zip) desde la web e',
    'importarlo directamente en CurseForge App o Prism Launcher.',
    '',
    `MODS INCLUIDOS (${addons.length})`,
    '------------------------------',
    list,
    '',
  ].join('\n');
}

export async function buildAndDownloadServerPack(
  config: ServerConfig,
  selectedAddons: AddonEntry[],
  targetOs: TargetOS,
  onProgress: PackProgressCallback
): Promise<string> {
  const zip = new JSZip();
  const slug = sanitizeSlug(config.serverName);
  const fullAddress = getFullServerAddress(config);
  const archiveName = `${slug}-launcher-v${sanitizeSlug(config.packVersion)}.zip`;

  const totalSteps = selectedAddons.length + 4;
  let completed = 0;

  onProgress({
    stage: 'Generando servers.dat y manifiesto del servidor',
    currentFile: 'servers.dat',
    percent: 10,
    completedFiles: 0,
    totalFiles: selectedAddons.length,
  });

  // 1. Real binary Minecraft servers.dat pre-configured with srv2270762.hstgr.cloud
  if (config.edition === 'java') {
    const serversDatBytes = buildMinecraftServersDat(config.serverName, fullAddress);
    zip.file('servers.dat', serversDatBytes);

    const optionsTxt = await fetchBundledOptionsTxt();
    if (optionsTxt) {
      zip.file('options.txt', optionsTxt);
    }
  }

  // 2. Manifest & LEEME
  const curseForgeFiles = selectedAddons
    .filter((a) => a.curseForgeProjectId && a.curseForgeFileId)
    .map((a) => ({
      projectID: a.curseForgeProjectId,
      fileID: a.curseForgeFileId,
      required: a.required,
    }));

  const manifestPayload = {
    minecraft: {
      version: config.minecraftVersion,
      modLoaders: [
        {
          id: getLoaderVersionId(config),
          primary: true,
        },
      ],
      recommendedRam: config.recommendedRamGb * 1024,
    },
    manifestType: 'minecraftModpack',
    manifestVersion: 1,
    name: config.serverName,
    version: config.packVersion,
    serverIp: fullAddress,
    files: curseForgeFiles,
    overrides: 'overrides',
    addonsInventory: selectedAddons.map((a) => ({
      name: a.name,
      fileName: a.fileName,
      folder: categoryFolder(a.category, config.edition),
      version: a.version,
      sizeBytes: a.sizeBytes,
      sha1: a.sha1 ?? null,
      sha512: a.sha512 ?? null,
      required: a.required,
      downloadUrl: a.downloadUrl ?? null,
    })),
  };

  zip.file('manifest.json', JSON.stringify(manifestPayload, null, 2));
  zip.file('LEEME.txt', generateReadmeTxt(config, selectedAddons));
  completed += 2;

  // 3. Auto-launcher scripts
  if (targetOs === 'windows' || targetOs === 'universal') {
    zip.file(
      `Jugar-${slug}.bat`,
      generateWindowsInstallerBat(config, selectedAddons)
    );
  }
  if (targetOs === 'macos' || targetOs === 'linux' || targetOs === 'universal') {
    zip.file(
      `jugar-${slug}.sh`,
      generateUnixInstallerSh(config, selectedAddons),
      { unixPermissions: '755' }
    );
  }
  completed += 1;

  // 4. Add uploaded local files or URL manifest entries
  for (let i = 0; i < selectedAddons.length; i++) {
    const addon = selectedAddons[i];
    const folder = categoryFolder(addon.category, config.edition);
    const zipPath = `${folder}/${addon.fileName}`;

    onProgress({
      stage: 'Verificando lista de mods y archivos',
      currentFile: addon.fileName,
      percent: Math.min(84, Math.round(((completed + i) / totalSteps) * 75) + 10),
      completedFiles: i + 1,
      totalFiles: selectedAddons.length,
    });

    if (addon.sourceType === 'uploaded') {
      const blob = await getAddonBlob(addon.id);
      if (blob) {
        zip.file(zipPath, blob);
      }
    } else if (addon.sourceType === 'sample') {
      zip.file(
        zipPath,
        `# Archivo de ejemplo: ${addon.name} (${formatBytes(addon.sizeBytes)})\n`
      );
    }

    await new Promise((r) => window.setTimeout(r, 25));
  }

  onProgress({
    stage: 'Empaquetando lanzador ZIP',
    currentFile: archiveName,
    percent: 92,
    completedFiles: selectedAddons.length,
    totalFiles: selectedAddons.length,
  });

  const zipBlob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    },
    (metadata) => {
      onProgress({
        stage: 'Empaquetando lanzador ZIP',
        currentFile: archiveName,
        percent: Math.min(99, 90 + Math.round(metadata.percent * 0.09)),
        completedFiles: selectedAddons.length,
        totalFiles: selectedAddons.length,
      });
    }
  );

  triggerBrowserDownload(zipBlob, archiveName);

  onProgress({
    stage: 'Lanzador descargado correctamente',
    currentFile: archiveName,
    percent: 100,
    completedFiles: selectedAddons.length,
    totalFiles: selectedAddons.length,
  });

  return archiveName;
}

export async function buildAndDownloadCurseForgePack(
  config: ServerConfig,
  selectedAddons: AddonEntry[]
): Promise<string> {
  const zip = new JSZip();
  const slug = sanitizeSlug(config.serverName);
  const fullAddress = getFullServerAddress(config);
  const archiveName = `${slug}-curseforge-v${sanitizeSlug(config.packVersion)}.zip`;

  const cfFiles = selectedAddons
    .filter((a) => a.curseForgeProjectId && a.curseForgeFileId)
    .map((a) => ({
      projectID: a.curseForgeProjectId,
      fileID: a.curseForgeFileId,
      required: a.required,
    }));

  const manifest = {
    minecraft: {
      version: config.minecraftVersion,
      modLoaders: [
        {
          id: getLoaderVersionId(config),
          primary: true,
        },
      ],
      recommendedRam: config.recommendedRamGb * 1024,
    },
    manifestType: 'minecraftModpack',
    manifestVersion: 1,
    name: config.serverName,
    version: config.packVersion,
    author: config.serverName,
    files: cfFiles,
    overrides: 'overrides',
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file(
    'overrides/servers.dat',
    buildMinecraftServersDat(config.serverName, fullAddress)
  );

  const optionsTxt = await fetchBundledOptionsTxt();
  if (optionsTxt) {
    zip.file('overrides/options.txt', optionsTxt);
  }

  // Also include any locally uploaded non-CurseForge jars inside overrides/mods
  for (const addon of selectedAddons) {
    if (addon.sourceType === 'uploaded') {
      const blob = await getAddonBlob(addon.id);
      if (blob) {
        const folder = categoryFolder(addon.category, config.edition);
        zip.file(`overrides/${folder}/${addon.fileName}`, blob);
      }
    }
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBrowserDownload(blob, archiveName);
  return archiveName;
}

export async function downloadSingleAddonFile(addon: AddonEntry): Promise<void> {
  if (addon.sourceType === 'uploaded') {
    const blob = await getAddonBlob(addon.id);
    if (blob) {
      triggerBrowserDownload(blob, addon.fileName);
      return;
    }
  }
  if (addon.sourceType === 'url' && addon.downloadUrl) {
    const anchor = document.createElement('a');
    anchor.href = addon.downloadUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return;
  }
  const blob = new Blob(
    [
      `Archivo: ${addon.name} (${addon.fileName})\nSube tu archivo real desde la pestaña "Gestionar Addons".\n`,
    ],
    { type: 'text/plain;charset=utf-8' }
  );
  triggerBrowserDownload(blob, addon.fileName);
}

export function downloadInstallerScriptOnly(
  config: ServerConfig,
  addons: AddonEntry[],
  os: 'windows' | 'unix'
): void {
  const slug = sanitizeSlug(config.serverName);
  if (os === 'windows') {
    const content = generateWindowsInstallerBat(config, addons);
    triggerBrowserDownload(
      new Blob([content], { type: 'text/plain;charset=utf-8' }),
      `Jugar-${slug}.bat`
    );
  } else {
    const content = generateUnixInstallerSh(config, addons);
    triggerBrowserDownload(
      new Blob([content], { type: 'text/x-shellscript;charset=utf-8' }),
      `jugar-${slug}.sh`
    );
  }
}
