const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function computeFileHash(filePath, algorithm) {
  const hash = crypto.createHash(algorithm);
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(65536);
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
    return hash.digest('hex').toLowerCase();
  } finally {
    fs.closeSync(fd);
  }
}

function verifyFileIntegrity(filePath, expected = {}) {
  if (!fs.existsSync(filePath)) {
    return { ok: false, reason: 'missing' };
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) {
    return { ok: false, reason: 'empty', actualSize: stat.size };
  }
  const expectedSize = Number(expected.size || expected.sizeBytes || 0);
  if (expectedSize > 0 && stat.size !== expectedSize) {
    return { ok: false, reason: 'size-mismatch', actualSize: stat.size, expectedSize };
  }
  if (expected.sha1) {
    const actualSha1 = computeFileHash(filePath, 'sha1');
    if (actualSha1 !== String(expected.sha1).toLowerCase()) {
      return { ok: false, reason: 'sha1-mismatch', actualSize: stat.size, actualSha1 };
    }
  }
  if (expected.sha512) {
    const actualSha512 = computeFileHash(filePath, 'sha512');
    if (actualSha512 !== String(expected.sha512).toLowerCase()) {
      return { ok: false, reason: 'sha512-mismatch', actualSize: stat.size, actualSha512 };
    }
  }
  return { ok: true, actualSize: stat.size };
}

function safeJoinInside(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('[MODPACK] Ruta fuera de la instancia bloqueada.');
  }
  return resolved;
}

function loadModpackState(instanceDir, fallbackManifest) {
  const statePath = path.join(instanceDir, '.yuyelight-modpack-state.json');
  try {
    if (fs.existsSync(statePath)) {
      return JSON.parse(fs.readFileSync(statePath, 'utf8'));
    }
  } catch {}
  return {
    packVersion: fallbackManifest.packVersion || '1.0.0',
    minecraftVersion: fallbackManifest.minecraftVersion || '1.21.1',
    loader: fallbackManifest.loader || 'NeoForge',
    loaderVersion: fallbackManifest.loaderVersion || '21.1.268',
    mods: fallbackManifest.mods || [],
    updatedAt: null,
  };
}

function saveModpackState(instanceDir, manifest) {
  ensureDir(instanceDir);
  const statePath = path.join(instanceDir, '.yuyelight-modpack-state.json');
  fs.writeFileSync(
    statePath,
    JSON.stringify(
      {
        packVersion: manifest.packVersion,
        minecraftVersion: manifest.minecraftVersion,
        loader: manifest.loader,
        loaderVersion: manifest.loaderVersion,
        mods: manifest.mods || [],
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );
}

function loadOptionalAddonFileNames(instanceDir) {
  const addonsPath = path.join(instanceDir, '.yuyelight-addons.json');
  try {
    if (fs.existsSync(addonsPath)) {
      const parsed = JSON.parse(fs.readFileSync(addonsPath, 'utf8'));
      if (Array.isArray(parsed)) {
        return new Set(parsed.map((a) => a.fileName).filter(Boolean));
      }
    }
  } catch {}
  return new Set();
}

function verifyModpackManifest(instanceDir, packManifest) {
  const mods = packManifest.mods || [];
  const modsDir = path.join(instanceDir, 'mods');
  const expectedJarNames = new Set();
  const optionalAddonFiles = loadOptionalAddonFileNames(instanceDir);
  const missing = [];
  const corrupted = [];
  const items = [];
  let verifiedCount = 0;

  for (const mod of mods) {
    const folder = mod.folder || 'mods';
    if (folder === 'mods') expectedJarNames.add(mod.fileName);
    const targetFile = safeJoinInside(instanceDir, folder, mod.fileName);
    const check = verifyFileIntegrity(targetFile, {
      size: mod.sizeBytes,
      sha1: mod.sha1,
      sha512: mod.sha512,
    });
    if (check.ok) {
      verifiedCount++;
      items.push({ ...mod, installed: true, verified: true, status: 'verified' });
    } else if (check.reason === 'missing') {
      missing.push(mod.fileName);
      items.push({ ...mod, installed: false, verified: false, status: 'missing' });
    } else {
      corrupted.push({ fileName: mod.fileName, reason: check.reason });
      items.push({ ...mod, installed: true, verified: false, status: check.reason });
    }
  }

  const extraFiles = [];
  if (fs.existsSync(modsDir)) {
    for (const file of fs.readdirSync(modsDir)) {
      if (
        file.toLowerCase().endsWith('.jar') &&
        !expectedJarNames.has(file) &&
        !optionalAddonFiles.has(file)
      ) {
        extraFiles.push(file);
      }
    }
  }

  return {
    ok: missing.length === 0 && corrupted.length === 0,
    packVersion: packManifest.packVersion || '1.0.0',
    totalCount: mods.length,
    verifiedCount,
    missing,
    corrupted,
    extraFiles,
    items,
  };
}

/**
 * Computes exact delta between installed modpack and a target modpack manifest.
 * Never re-downloads any mod whose disk file already matches target size + hash.
 */
function computeModpackDiff(currentManifest, targetManifest, instanceDir) {
  const currentByKey = new Map();
  for (const m of currentManifest.mods || []) {
    const key = m.id || m.name.toLowerCase();
    currentByKey.set(key, m);
  }
  const targetByKey = new Map();
  for (const m of targetManifest.mods || []) {
    const key = m.id || m.name.toLowerCase();
    targetByKey.set(key, m);
  }

  const added = [];
  const updated = [];
  const removed = [];
  const unchanged = [];
  const affectedDepsSet = new Set();
  let totalDownloadBytes = 0;

  for (const [key, tMod] of targetByKey.entries()) {
    const cMod = currentByKey.get(key);
    const targetPath = safeJoinInside(instanceDir, tMod.folder || 'mods', tMod.fileName);
    const diskValid = verifyFileIntegrity(targetPath, {
      size: tMod.sizeBytes,
      sha1: tMod.sha1,
      sha512: tMod.sha512,
    }).ok;

    if (!cMod) {
      added.push({ mod: tMod, needsDownload: !diskValid });
      if (!diskValid) totalDownloadBytes += Number(tMod.sizeBytes || 0);
      for (const d of tMod.dependencies || []) affectedDepsSet.add(d);
    } else if (
      cMod.fileName !== tMod.fileName ||
      cMod.version !== tMod.version ||
      (tMod.sha1 && cMod.sha1 !== tMod.sha1) ||
      (tMod.sha512 && cMod.sha512 !== tMod.sha512)
    ) {
      updated.push({ from: cMod, to: tMod, needsDownload: !diskValid });
      if (!diskValid) totalDownloadBytes += Number(tMod.sizeBytes || 0);
      for (const d of tMod.dependencies || []) affectedDepsSet.add(d);
      if (tMod.isDependency) affectedDepsSet.add(tMod.name);
    } else if (!diskValid) {
      updated.push({ from: cMod, to: tMod, needsDownload: true, repairOnly: true });
      totalDownloadBytes += Number(tMod.sizeBytes || 0);
    } else {
      unchanged.push(tMod);
    }
  }

  for (const [key, cMod] of currentByKey.entries()) {
    if (!targetByKey.has(key)) {
      removed.push(cMod);
      if (cMod.isDependency) affectedDepsSet.add(cMod.name);
    }
  }

  return {
    fromVersion: currentManifest.packVersion || '1.0.0',
    toVersion: targetManifest.packVersion || currentManifest.packVersion || '1.0.0',
    hasChanges: added.length > 0 || updated.length > 0 || removed.length > 0,
    added,
    updated,
    removed,
    unchanged,
    affectedDependencies: Array.from(affectedDepsSet),
    totalDownloadBytes,
  };
}

function createModpackBackup(instanceDir, backupsRoot, fromVersion) {
  ensureDir(backupsRoot);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = 'modpack-v' + String(fromVersion || '1.0.0').replace(/[^a-zA-Z0-9._-]/g, '_') + '-' + stamp;
  const backupDir = safeJoinInside(backupsRoot, backupId);
  const modsBackupDir = path.join(backupDir, 'mods');
  ensureDir(modsBackupDir);

  const srcModsDir = path.join(instanceDir, 'mods');
  let copiedFiles = 0;
  if (fs.existsSync(srcModsDir)) {
    for (const file of fs.readdirSync(srcModsDir)) {
      const src = path.join(srcModsDir, file);
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, path.join(modsBackupDir, file));
        copiedFiles++;
      }
    }
  }

  const statePath = path.join(instanceDir, '.yuyelight-modpack-state.json');
  if (fs.existsSync(statePath)) {
    fs.copyFileSync(statePath, path.join(backupDir, '.yuyelight-modpack-state.json'));
  }

  const meta = {
    backupId,
    fromVersion: fromVersion || '1.0.0',
    createdAt: new Date().toISOString(),
    copiedFiles,
  };
  fs.writeFileSync(path.join(backupDir, 'backup-meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  return meta;
}

function listModpackBackups(backupsRoot) {
  if (!fs.existsSync(backupsRoot)) return [];
  const entries = [];
  for (const name of fs.readdirSync(backupsRoot)) {
    const metaPath = path.join(backupsRoot, name, 'backup-meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        entries.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')));
      } catch {}
    }
  }
  return entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function restoreModpackBackup(instanceDir, backupsRoot, backupId) {
  const backupDir = safeJoinInside(backupsRoot, backupId);
  const modsBackupDir = path.join(backupDir, 'mods');
  if (!fs.existsSync(modsBackupDir)) {
    throw new Error('[MODPACK] Copia de seguridad no encontrada: ' + backupId);
  }

  const dstModsDir = path.join(instanceDir, 'mods');
  ensureDir(dstModsDir);
  const optionalAddonFiles = loadOptionalAddonFileNames(instanceDir);

  // Clean only non-optional mod jars before restoring backed-up jars
  for (const file of fs.readdirSync(dstModsDir)) {
    if (file.toLowerCase().endsWith('.jar') && !optionalAddonFiles.has(file)) {
      try { fs.unlinkSync(path.join(dstModsDir, file)); } catch {}
    }
  }
  for (const file of fs.readdirSync(modsBackupDir)) {
    const src = path.join(modsBackupDir, file);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(dstModsDir, file));
    }
  }

  const savedState = path.join(backupDir, '.yuyelight-modpack-state.json');
  if (fs.existsSync(savedState)) {
    fs.copyFileSync(savedState, path.join(instanceDir, '.yuyelight-modpack-state.json'));
  }

  const meta = JSON.parse(fs.readFileSync(path.join(backupDir, 'backup-meta.json'), 'utf8'));
  return { ok: true, restoredBackupId: backupId, restoredVersion: meta.fromVersion };
}

/**
 * Applies a delta modpack update with mandatory pre-update backup and automatic rollback on failure.
 * Preserves saves/, screenshots/, options.txt, config/, and user optional addons.
 */
async function applyModpackUpdate({
  instanceDir,
  backupsRoot,
  currentManifest,
  targetManifest,
  downloadAndVerifyFn,
  onProgress = () => {},
}) {
  ensureDir(instanceDir);
  ensureDir(path.join(instanceDir, 'mods'));

  const diff = computeModpackDiff(currentManifest, targetManifest, instanceDir);
  if (!diff.hasChanges) {
    saveModpackState(instanceDir, targetManifest);
    return {
      ok: true,
      noChanges: true,
      packVersion: targetManifest.packVersion,
      downloadedCount: 0,
      skippedCount: diff.unchanged.length,
    };
  }

  onProgress('Creando copia de seguridad del modpack v' + diff.fromVersion, 'Conservando mods actuales...', 10);
  const backup = createModpackBackup(instanceDir, backupsRoot, diff.fromVersion);

  const stagingDir = path.join(instanceDir, '.yuyelight-staging-' + Date.now());
  ensureDir(stagingDir);

  const toDownload = [
    ...diff.added.filter((a) => a.needsDownload).map((a) => a.mod),
    ...diff.updated.filter((u) => u.needsDownload).map((u) => u.to),
  ];

  try {
    let done = 0;
    for (const mod of toDownload) {
      const stagedFile = safeJoinInside(stagingDir, mod.fileName);
      const pct = 15 + Math.round(((done + 1) / Math.max(1, toDownload.length)) * 65);
      onProgress(
        'Descargando actualización del modpack (' + (done + 1) + '/' + toDownload.length + ')',
        mod.name + ' (' + mod.fileName + ')',
        pct
      );
      await downloadAndVerifyFn(mod.downloadUrl, stagedFile, {
        size: mod.sizeBytes,
        sha1: mod.sha1,
        sha512: mod.sha512,
      });
      done++;
    }

    // Apply file swaps only after every single downloaded file passed hash verification
    onProgress('Aplicando cambios del modpack', 'Actualizando mods verificados...', 86);
    for (const u of diff.updated) {
      if (u.from.fileName !== u.to.fileName) {
        const oldPath = safeJoinInside(instanceDir, u.from.folder || 'mods', u.from.fileName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
    }
    for (const rem of diff.removed) {
      const oldPath = safeJoinInside(instanceDir, rem.folder || 'mods', rem.fileName);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    for (const mod of toDownload) {
      const stagedFile = safeJoinInside(stagingDir, mod.fileName);
      const finalPath = safeJoinInside(instanceDir, mod.folder || 'mods', mod.fileName);
      ensureDir(path.dirname(finalPath));
      fs.renameSync(stagedFile, finalPath);
    }

    // Final full manifest integrity check
    const verification = verifyModpackManifest(instanceDir, targetManifest);
    if (!verification.ok) {
      throw new Error(
        '[MODPACK] La verificación final falló tras actualizar (faltan ' +
          verification.missing.length +
          ', corruptos ' +
          verification.corrupted.length +
          ').'
      );
    }

    saveModpackState(instanceDir, targetManifest);
    fs.rmSync(stagingDir, { recursive: true, force: true });

    onProgress('Modpack actualizado a v' + targetManifest.packVersion, 'Verificación completada.', 100);
    return {
      ok: true,
      backupId: backup.backupId,
      packVersion: targetManifest.packVersion,
      downloadedCount: toDownload.length,
      skippedCount: diff.unchanged.length,
      removedCount: diff.removed.length,
    };
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    restoreModpackBackup(instanceDir, backupsRoot, backup.backupId);
    return {
      ok: false,
      rolledBack: true,
      backupId: backup.backupId,
      error: err && err.message ? err.message : String(err),
    };
  }
}

module.exports = {
  computeFileHash,
  verifyFileIntegrity,
  loadModpackState,
  saveModpackState,
  verifyModpackManifest,
  computeModpackDiff,
  createModpackBackup,
  listModpackBackups,
  restoreModpackBackup,
  applyModpackUpdate,
};
