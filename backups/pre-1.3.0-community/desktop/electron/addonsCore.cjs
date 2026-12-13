const fs = require('fs');
const path = require('path');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function safeJoinInside(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('[ADDONS] Ruta fuera de la instancia bloqueada.');
  }
  return resolved;
}

function getAddonTargetFolder(addon) {
  const lower = String(addon.fileName || '').toLowerCase();
  if (lower.endsWith('.zip')) return 'resourcepacks';
  return 'mods';
}

function loadInstalledAddons(instanceDir) {
  const registryPath = path.join(instanceDir, '.yuyelight-addons.json');
  try {
    if (fs.existsSync(registryPath)) {
      const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function saveInstalledAddons(instanceDir, list) {
  ensureDir(instanceDir);
  fs.writeFileSync(path.join(instanceDir, '.yuyelight-addons.json'), JSON.stringify(list, null, 2), 'utf8');
}

function evaluateAddonCompatibility(addon, packConfig, installedOptional = []) {
  const reasons = [];
  const missingDependencies = [];
  const lowerFile = String(addon.fileName || '').toLowerCase();

  // Strictly block Minecraft Bedrock packages from Java NeoForge
  if (
    addon.edition === 'bedrock' ||
    lowerFile.endsWith('.mcaddon') ||
    lowerFile.endsWith('.mcpack') ||
    lowerFile.endsWith('.mcworld')
  ) {
    reasons.push('Addon de Minecraft Bedrock incompatible con Minecraft Java NeoForge ' + packConfig.minecraftVersion + '.');
  }

  if (addon.edition && addon.edition !== (packConfig.edition || 'java')) {
    reasons.push('Edición incompatible (' + addon.edition + ' vs ' + (packConfig.edition || 'java') + ').');
  }
  if (addon.minecraftVersion !== packConfig.minecraftVersion) {
    reasons.push('Requiere Minecraft ' + addon.minecraftVersion + ' (instancia actual: ' + packConfig.minecraftVersion + ').');
  }
  if (addon.loader !== packConfig.loader) {
    reasons.push('Requiere cargador ' + addon.loader + ' (instancia actual: ' + packConfig.loader + ' ' + packConfig.loaderVersion + ').');
  }

  const availableNames = new Set((packConfig.mods || []).map((m) => m.name.toLowerCase()));
  for (const opt of installedOptional) {
    if (opt && opt.name) availableNames.add(opt.name.toLowerCase());
  }

  for (const dep of addon.dependencies || []) {
    if (!availableNames.has(String(dep).toLowerCase())) {
      missingDependencies.push(dep);
    }
  }
  if (missingDependencies.length > 0) {
    reasons.push('Faltan dependencias: ' + missingDependencies.join(', ') + '.');
  }

  for (const conflict of addon.incompatibleWith || []) {
    if (availableNames.has(String(conflict).toLowerCase())) {
      reasons.push('Conflicto detectado con: ' + conflict + '.');
    }
  }

  return {
    compatible: reasons.length === 0,
    reasons,
    missingDependencies,
  };
}

function listAddonsWithStatus(instanceDir, catalog, packConfig) {
  const installed = loadInstalledAddons(instanceDir);
  const installedById = new Map(installed.map((a) => [a.id, a]));
  const seenIds = new Set();

  const items = (catalog || []).map((addon) => {
    seenIds.add(addon.id);
    const saved = installedById.get(addon.id);
    const folder = (saved && saved.folder) || getAddonTargetFolder(addon);
    const actualFileName = (saved && saved.fileName) || addon.fileName;
    const targetPath = safeJoinInside(instanceDir, folder, actualFileName);
    const onDisk = fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0;
    const isInstalled = Boolean(saved) && onDisk;
    const compat = evaluateAddonCompatibility(addon, packConfig, installed);
    return {
      ...addon,
      version: isInstalled && saved.version ? saved.version : addon.version,
      fileName: isInstalled && saved.fileName ? saved.fileName : addon.fileName,
      sizeBytes: isInstalled && saved.sizeBytes ? saved.sizeBytes : addon.sizeBytes,
      sha1: isInstalled && saved.sha1 ? saved.sha1 : addon.sha1,
      sha512: isInstalled && saved.sha512 ? saved.sha512 : addon.sha512,
      folder,
      installed: isInstalled,
      compatibility: compat,
    };
  });

  // Also include dynamically searched/installed addons not in the static catalog so they persist across restarts
  for (const saved of installed) {
    if (seenIds.has(saved.id)) continue;
    const folder = saved.folder || getAddonTargetFolder(saved);
    const targetPath = safeJoinInside(instanceDir, folder, saved.fileName);
    const onDisk = fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0;
    if (!onDisk) continue;
    items.unshift({
      id: saved.id,
      name: saved.name,
      description: saved.description || 'Addon compatible instalado desde búsqueda oficial.',
      imageUrl: saved.imageUrl || '',
      author: saved.author || saved.provider || 'Comunidad',
      version: saved.version || '1.21.1',
      edition: 'java',
      minecraftVersion: packConfig.minecraftVersion || '1.21.1',
      loader: packConfig.loader || 'NeoForge',
      minLoaderVersion: '21.1.0',
      side: saved.side || 'client',
      category: saved.category || 'Calidad de vida',
      dependencies: saved.dependencies || [],
      incompatibleWith: [],
      sizeBytes: saved.sizeBytes || 0,
      fileName: saved.fileName,
      provider: saved.provider || 'modrinth',
      sourceName: saved.provider === 'curseforge' ? 'CurseForge' : 'Modrinth',
      sourceUrl: saved.sourceUrl || '',
      sha1: saved.sha1 || null,
      sha512: saved.sha512 || null,
      folder,
      installed: true,
      compatibility: { compatible: true, reasons: [], missingDependencies: [] },
    });
  }

  return items;
}

async function installOptionalAddon({
  instanceDir,
  addon,
  packConfig,
  downloadEngine,
  resolverOptions = {},
  onProgress,
  signal,
}) {
  const installed = loadInstalledAddons(instanceDir);
  const compat = evaluateAddonCompatibility(addon, packConfig, installed);
  if (!compat.compatible) {
    throw new Error('[ADDONS] No se puede instalar ' + addon.name + ': ' + compat.reasons.join(' '));
  }

  // Resolve real official download metadata from Modrinth API v2 or CurseForge API v1
  let resolved;
  if (downloadEngine && typeof downloadEngine.resolveAddonDownload === 'function') {
    resolved = await downloadEngine.resolveAddonDownload(addon, {
      minecraftVersion: packConfig.minecraftVersion || '1.21.1',
      loader: packConfig.loader || 'NeoForge',
      ...resolverOptions,
    });
  } else {
    throw new Error('[ADDONS] Motor de descargas no inicializado.');
  }

  const finalFileName = path.basename(resolved.fileName || addon.fileName);
  const lowerFinal = finalFileName.toLowerCase();
  if (lowerFinal.endsWith('.mcaddon') || lowerFinal.endsWith('.mcpack') || lowerFinal.endsWith('.mcworld')) {
    throw new Error('[ADDONS] Bloqueado: archivo Bedrock incompatible con Minecraft Java NeoForge 1.21.1.');
  }

  // Never overwrite any of the 26 official core modpack jars
  const coreFiles = new Set((packConfig.mods || []).map((m) => m.fileName.toLowerCase()));
  if (coreFiles.has(lowerFinal)) {
    throw new Error('[ADDONS] El archivo coincide con un mod oficial del modpack y no puede sobrescribirse.');
  }

  const folder = resolved.projectType === 'resourcepack' || lowerFinal.endsWith('.zip') ? 'resourcepacks' : 'mods';
  const targetPath = safeJoinInside(instanceDir, folder, finalFileName);
  ensureDir(path.dirname(targetPath));

  const dlResult = await downloadEngine.downloadFileSafe({
    url: resolved.downloadUrl,
    destPath: targetPath,
    expected: {
      size: resolved.sizeBytes,
      sha1: resolved.sha1,
      sha512: resolved.sha512,
    },
    provider: resolved.providerLabel || resolved.provider || 'Modrinth',
    fileName: finalFileName,
    signal,
    onProgress,
    allowLocalhostForTests: Boolean(resolverOptions.allowLocalhostForTests),
  });

  // Clean up any previous file if this addon ID was upgraded to a newer version filename
  const previous = installed.find((a) => a.id === addon.id);
  if (previous && previous.fileName && previous.fileName !== finalFileName) {
    const prevPath = safeJoinInside(instanceDir, previous.folder || folder, previous.fileName);
    if (!coreFiles.has(previous.fileName.toLowerCase()) && fs.existsSync(prevPath)) {
      try { fs.unlinkSync(prevPath); } catch {}
    }
  }

  const next = installed.filter((a) => a.id !== addon.id);
  next.push({
    id: addon.id,
    name: addon.name,
    provider: resolved.provider || addon.provider || 'modrinth',
    version: resolved.version || addon.version,
    fileName: finalFileName,
    folder,
    sizeBytes: dlResult.bytes || resolved.sizeBytes || 0,
    sha1: resolved.sha1 || null,
    sha512: resolved.sha512 || null,
    author: addon.author || '',
    category: addon.category || 'Calidad de vida',
    description: addon.description || '',
    imageUrl: addon.imageUrl || '',
    sourceUrl: addon.sourceUrl || '',
    dependencies: addon.dependencies || [],
    installedAt: new Date().toISOString(),
  });
  saveInstalledAddons(instanceDir, next);

  return {
    ok: true,
    id: addon.id,
    name: addon.name,
    provider: resolved.provider,
    version: resolved.version,
    fileName: finalFileName,
    sizeBytes: dlResult.bytes || resolved.sizeBytes || 0,
    sha1: resolved.sha1 || null,
    sha512: resolved.sha512 || null,
    resumed: Boolean(dlResult.resumed),
    targetPath,
  };
}

function uninstallOptionalAddon({ instanceDir, addonId, packConfig }) {
  const installed = loadInstalledAddons(instanceDir);
  const entry = installed.find((a) => a.id === addonId);
  if (!entry) {
    return { ok: false, error: 'Addon no encontrado entre los opcionales instalados.' };
  }

  // Safety guard: never remove any of the 26 official Homestead Colonies mods
  const coreFiles = new Set((packConfig.mods || []).map((m) => m.fileName.toLowerCase()));
  if (coreFiles.has(String(entry.fileName || '').toLowerCase())) {
    return { ok: false, error: 'No se permite eliminar un mod oficial del modpack.' };
  }

  const targetPath = safeJoinInside(instanceDir, entry.folder || 'mods', entry.fileName);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  const partPath = targetPath + '.part';
  if (fs.existsSync(partPath)) {
    try { fs.unlinkSync(partPath); } catch {}
  }
  const next = installed.filter((a) => a.id !== addonId);
  saveInstalledAddons(instanceDir, next);
  return { ok: true, removedId: addonId };
}

module.exports = {
  loadInstalledAddons,
  evaluateAddonCompatibility,
  listAddonsWithStatus,
  installOptionalAddon,
  uninstallOptionalAddon,
};
