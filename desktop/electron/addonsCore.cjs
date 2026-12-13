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
  return (catalog || []).map((addon) => {
    const folder = getAddonTargetFolder(addon);
    const targetPath = safeJoinInside(instanceDir, folder, addon.fileName);
    const onDisk = fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0;
    const isInstalled = installedById.has(addon.id) && onDisk;
    const compat = evaluateAddonCompatibility(addon, packConfig, installed);
    return {
      ...addon,
      folder,
      installed: isInstalled,
      compatibility: compat,
    };
  });
}

async function installOptionalAddon({ instanceDir, addon, packConfig, downloadAndVerifyFn }) {
  const installed = loadInstalledAddons(instanceDir);
  const compat = evaluateAddonCompatibility(addon, packConfig, installed);
  if (!compat.compatible) {
    throw new Error('[ADDONS] No se puede instalar ' + addon.name + ': ' + compat.reasons.join(' '));
  }

  // Never overwrite any of the 26 official core modpack jars
  const coreFiles = new Set((packConfig.mods || []).map((m) => m.fileName.toLowerCase()));
  if (coreFiles.has(String(addon.fileName || '').toLowerCase())) {
    throw new Error('[ADDONS] El archivo coincide con un mod oficial del modpack y no puede sobrescribirse.');
  }

  const folder = getAddonTargetFolder(addon);
  const targetPath = safeJoinInside(instanceDir, folder, addon.fileName);
  ensureDir(path.dirname(targetPath));

  await downloadAndVerifyFn(addon.downloadUrl, targetPath, {
    size: addon.sizeBytes,
    sha1: addon.sha1,
    sha512: addon.sha512,
  });

  const next = installed.filter((a) => a.id !== addon.id);
  next.push({
    id: addon.id,
    name: addon.name,
    version: addon.version,
    fileName: addon.fileName,
    folder,
    installedAt: new Date().toISOString(),
  });
  saveInstalledAddons(instanceDir, next);
  return { ok: true, id: addon.id, targetPath };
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
  const next = installed.filter((a) => a.id !== addonId);
  saveInstalledAddons(instanceDir, next);
  return { ok: true, removedId: addonId };
}

module.exports = {
  evaluateAddonCompatibility,
  listAddonsWithStatus,
  installOptionalAddon,
  uninstallOptionalAddon,
};
