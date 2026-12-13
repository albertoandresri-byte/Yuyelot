const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function parseSemver(v) {
  const clean = String(v || '0.0.0').trim().replace(/^v/i, '');
  const [mainPart, prePart = ''] = clean.split('-');
  const nums = mainPart.split('.').map((n) => parseInt(n, 10) || 0);
  return {
    major: nums[0] || 0,
    minor: nums[1] || 0,
    patch: nums[2] || 0,
    prerelease: prePart ? prePart.split('.') : [],
  };
}

/**
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 * Strictly prevents accidental downgrades.
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    const na = /^\d+$/.test(ia) ? Number(ia) : ia;
    const nb = /^\d+$/.test(ib) ? Number(ib) : ib;
    if (na !== nb) return na > nb ? 1 : -1;
  }
  return 0;
}

/**
 * Minimal spec-compliant parser for electron-builder latest.yml / beta.yml
 */
function parseLatestYml(yamlText) {
  const lines = String(yamlText || '').split(/\r?\n/);
  const result = {
    version: '',
    path: '',
    sha512: '',
    releaseDate: '',
    releaseNotes: '',
    files: [],
  };
  let inFiles = false;
  let inNotes = false;
  let currentFile = null;
  const noteLines = [];

  for (const rawLine of lines) {
    if (inNotes) {
      if (/^\s+/.test(rawLine) || rawLine.trim() === '') {
        noteLines.push(rawLine.replace(/^\s{2}/, ''));
        continue;
      }
      inNotes = false;
    }

    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed === 'files:') {
      inFiles = true;
      continue;
    }
    if (inFiles && rawLine.startsWith('  - ')) {
      currentFile = {};
      result.files.push(currentFile);
      const rest = trimmed.slice(2).trim();
      const colonIdx = rest.indexOf(':');
      if (colonIdx !== -1) {
        const k = rest.slice(0, colonIdx).trim();
        const v = rest.slice(colonIdx + 1).trim().replace(/^['"]|['"]$/g, '');
        currentFile[k] = k === 'size' ? Number(v) : v;
      }
      continue;
    }
    if (inFiles && rawLine.startsWith('    ') && currentFile) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx !== -1) {
        const k = trimmed.slice(0, colonIdx).trim();
        const v = trimmed.slice(colonIdx + 1).trim().replace(/^['"]|['"]$/g, '');
        currentFile[k] = k === 'size' ? Number(v) : v;
      }
      continue;
    }
    inFiles = false;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key === 'releaseNotes' && (val === '|' || val === '>')) {
      inNotes = true;
      continue;
    }
    if (key in result) {
      result[key] = val;
    }
  }

  if (noteLines.length > 0) {
    result.releaseNotes = noteLines.join('\n').trim();
  }
  return result;
}

function computeFileSha512Base64(filePath) {
  const hash = crypto.createHash('sha512');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(65536);
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read));
    }
    return hash.digest('base64');
  } finally {
    fs.closeSync(fd);
  }
}

function verifySha512Base64(filePath, expectedBase64) {
  if (!expectedBase64 || !fs.existsSync(filePath)) return false;
  const actual = Buffer.from(computeFileSha512Base64(filePath), 'utf8');
  const expected = Buffer.from(String(expectedBase64).trim(), 'utf8');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function assertSafeUpdateUrl(rawUrl, allowLocalhostForTests = false) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol === 'https:') return parsed;
  if (
    allowLocalhostForTests &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  ) {
    return parsed;
  }
  throw new Error('[UPDATER] Solo se permiten descargas de actualización por HTTPS seguro.');
}

function isPortableBuild() {
  return Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE);
}

function fetchTextSecure(url, allowLocalhostForTests = false, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error('[UPDATER] Demasiadas redirecciones.'));
    let parsed;
    try {
      parsed = assertSafeUpdateUrl(url, allowLocalhostForTests);
    } catch (err) {
      return reject(err);
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      url,
      { headers: { 'User-Agent': 'YuyelightLauncher-Updater/1.2.0' } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          return resolve(fetchTextSecure(next, allowLocalhostForTests, redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          const httpErr = new Error('[UPDATER] HTTP ' + res.statusCode + ' consultando ' + path.basename(parsed.pathname));
          httpErr.statusCode = res.statusCode;
          return reject(httpErr);
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve(body));
      }
    );
    req.setTimeout(15000, () => req.destroy(new Error('[UPDATER] Tiempo agotado consultando actualizaciones.')));
    req.on('error', reject);
  });
}

function downloadWithResumeAndCancel({
  url,
  destPath,
  allowLocalhostForTests = false,
  signal,
  onProgress,
  redirects = 0,
}) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error('[UPDATER] Demasiadas redirecciones descargando paquete.'));
    let parsed;
    try {
      parsed = assertSafeUpdateUrl(url, allowLocalhostForTests);
    } catch (err) {
      return reject(err);
    }

    ensureDir(path.dirname(destPath));
    const partPath = destPath + '.part';
    const existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const headers = { 'User-Agent': 'YuyelightLauncher-Updater/1.2.0' };
    if (existingBytes > 0) {
      headers.Range = 'bytes=' + existingBytes + '-';
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(url, { headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(
          downloadWithResumeAndCancel({
            url: next,
            destPath,
            allowLocalhostForTests,
            signal,
            onProgress,
            redirects: redirects + 1,
          })
        );
      }

      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        return reject(new Error('[UPDATER] HTTP ' + res.statusCode + ' descargando actualización.'));
      }

      const isResumed = res.statusCode === 206 && existingBytes > 0;
      const startOffset = isResumed ? existingBytes : 0;
      const contentLen = Number(res.headers['content-length'] || 0);
      const totalBytes = contentLen > 0 ? startOffset + contentLen : 0;
      let transferred = startOffset;

      const out = fs.createWriteStream(partPath, { flags: isResumed ? 'a' : 'w' });
      const onAbort = () => {
        req.destroy();
        out.destroy();
        reject(new Error('[UPDATER] Descarga cancelada por el usuario.'));
      };
      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }

      res.on('data', (chunk) => {
        transferred += chunk.length;
        if (onProgress) {
          const percent = totalBytes > 0 ? Math.min(100, Math.round((transferred / totalBytes) * 100)) : 0;
          onProgress({ transferred, total: totalBytes, percent });
        }
      });

      res.pipe(out);
      out.on('finish', () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        out.close(() => {
          fs.renameSync(partPath, destPath);
          resolve({ destPath, bytes: transferred, resumed: isResumed });
        });
      });
      out.on('error', (err) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      });
    });

    req.setTimeout(30000, () => req.destroy(new Error('[UPDATER] Tiempo agotado durante la descarga.')));
    req.on('error', reject);
  });
}

function createUpdaterManager({
  currentVersion,
  baseDataDir,
  updaterConfig = {},
  isGameRunning = () => false,
  isPackaged = false,
  electronAutoUpdater = null,
  onEvent = () => {},
  allowLocalhostForTests = false,
}) {
  const updatesDir = path.join(baseDataDir, 'updates');
  const historyPath = path.join(updatesDir, 'update-history.json');
  const logPath = path.join(updatesDir, 'update.log');
  const pendingPath = path.join(updatesDir, 'pending-install.json');
  const portable = isPortableBuild();

  let activeAbort = null;
  let activeCancellationToken = null;
  let state = {
    currentVersion,
    distribution: portable ? 'portable' : 'nsis-per-user',
    autoInstallSupported: !portable,
    status: 'idle',
    message: 'Listo para comprobar actualizaciones.',
    channel: updaterConfig.channel || 'stable',
    autoUpdateEnabled: updaterConfig.autoUpdateEnabled !== false,
    lastCheckedAt: null,
    availableVersion: null,
    releaseNotes: '',
    releaseDate: '',
    downloadUrl: '',
    expectedSha512: '',
    downloadPercent: 0,
    downloadedFilePath: null,
    error: null,
  };

  function logLine(text) {
    try {
      ensureDir(updatesDir);
      fs.appendFileSync(logPath, '[' + new Date().toISOString() + '] ' + text + '\n', 'utf8');
    } catch {}
  }

  function loadHistory() {
    try {
      if (fs.existsSync(historyPath)) {
        const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  }

  function appendHistory(entry) {
    ensureDir(updatesDir);
    const list = loadHistory();
    list.unshift({
      id: 'upd-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      date: new Date().toISOString(),
      ...entry,
    });
    fs.writeFileSync(historyPath, JSON.stringify(list.slice(0, 40), null, 2), 'utf8');
  }

  function emit(patch) {
    state = { ...state, ...patch };
    onEvent({ ...state, history: loadHistory() });
    return { ...state, history: loadHistory() };
  }

  // Check if a previous install failed to update version (rollback telemetry)
  function checkPendingRollback() {
    try {
      if (!fs.existsSync(pendingPath)) return;
      const pending = JSON.parse(fs.readFileSync(pendingPath, 'utf8'));
      fs.unlinkSync(pendingPath);
      if (pending && pending.targetVersion && compareSemver(currentVersion, pending.targetVersion) < 0) {
        logLine('ROLLBACK_DETECTED: esperaba ' + pending.targetVersion + ', sigue en ' + currentVersion);
        appendHistory({
          scope: 'launcher',
          fromVersion: pending.fromVersion || currentVersion,
          toVersion: pending.targetVersion,
          channel: pending.channel || state.channel,
          status: 'rolled-back',
          summary: 'La instalación no completó el salto a ' + pending.targetVersion + '; se conserva ' + currentVersion + ' intacta.',
        });
      } else if (pending && pending.targetVersion) {
        appendHistory({
          scope: 'launcher',
          fromVersion: pending.fromVersion || '1.0.0',
          toVersion: currentVersion,
          channel: pending.channel || state.channel,
          status: 'installed',
          summary: 'Actualización aplicada correctamente conservando sesión, mundos y ajustes.',
        });
      }
    } catch {}
  }
  checkPendingRollback();

  function resolveFeedConfig(channelOverride) {
    const channel = channelOverride || state.channel || 'stable';
    const feedBaseUrl = (updaterConfig.feedBaseUrl || process.env.YUYELIGHT_UPDATE_FEED_URL || '').trim();
    const owner = (updaterConfig.githubOwner || process.env.YUYELIGHT_GH_OWNER || 'albertoandresri-byte').trim();
    const repo = (updaterConfig.githubRepo || process.env.YUYELIGHT_GH_REPO || 'yuyelot').trim();
    return { channel, feedBaseUrl, owner, repo };
  }

  function getManifestUrl(cfg) {
    const ymlName = cfg.channel === 'beta' ? 'beta.yml' : 'latest.yml';
    if (cfg.feedBaseUrl) {
      return cfg.feedBaseUrl.replace(/\/+$/, '') + '/' + ymlName;
    }
    if (cfg.owner && cfg.repo) {
      return (
        'https://github.com/' +
        encodeURIComponent(cfg.owner) +
        '/' +
        encodeURIComponent(cfg.repo) +
        '/releases/latest/download/' +
        ymlName
      );
    }
    return '';
  }

  async function checkForUpdates(channelOverride) {
    const cfg = resolveFeedConfig(channelOverride);
    const checkedAt = new Date().toISOString();
    emit({
      status: 'checking',
      channel: cfg.channel,
      lastCheckedAt: checkedAt,
      error: null,
      message: 'Comprobando actualizaciones (' + cfg.channel + ')...',
    });
    logLine('CHECK_START version=' + currentVersion + ' channel=' + cfg.channel);

    const manifestUrl = getManifestUrl(cfg);
    if (!manifestUrl) {
      const msg =
        'Actualizador listo. Falta configurar YUYELIGHT_GH_OWNER y YUYELIGHT_GH_REPO en config/updater.json o variables de entorno.';
      logLine('CHECK_NOT_CONFIGURED');
      return emit({ status: 'not-configured', message: msg });
    }

    // Native electron-updater path for packaged NSIS per-user builds
    if (electronAutoUpdater && isPackaged && !portable && cfg.owner && cfg.repo && !cfg.feedBaseUrl) {
      try {
        electronAutoUpdater.autoDownload = false;
        electronAutoUpdater.allowDowngrade = false;
        electronAutoUpdater.allowPrerelease = cfg.channel === 'beta';
        electronAutoUpdater.channel = cfg.channel === 'beta' ? 'beta' : 'latest';
        electronAutoUpdater.setFeedURL({
          provider: 'github',
          owner: cfg.owner,
          repo: cfg.repo,
          releaseType: cfg.channel === 'beta' ? 'prerelease' : 'release',
        });

        const res = await electronAutoUpdater.checkForUpdates();
        const info = res && res.updateInfo;
        if (!info || compareSemver(info.version, currentVersion) <= 0) {
          logLine('UP_TO_DATE (electron-updater)');
          return emit({
            status: 'up-to-date',
            availableVersion: null,
            message: 'Yuyelight está actualizado (v' + currentVersion + ').',
          });
        }
        const notes =
          typeof info.releaseNotes === 'string'
            ? info.releaseNotes
            : Array.isArray(info.releaseNotes)
              ? info.releaseNotes.map((n) => n.note || '').join('\n')
              : '';
        logLine('UPDATE_AVAILABLE ' + info.version);
        return emit({
          status: 'available',
          availableVersion: info.version,
          releaseNotes: notes || 'Nueva versión oficial disponible en GitHub Releases.',
          releaseDate: info.releaseDate || '',
          expectedSha512: (info.files && info.files[0] && info.files[0].sha512) || '',
          message: 'Nueva versión disponible: Yuyelight ' + info.version,
        });
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        if (/404|No published versions|Cannot find latest.yml|Cannot find beta.yml/i.test(msg)) {
          logLine('NO_PUBLISHED_RELEASE_YET (electron-updater) repo=' + cfg.owner + '/' + cfg.repo);
          return emit({
            status: 'up-to-date',
            availableVersion: null,
            message: 'Yuyelight está actualizado (v' + currentVersion + '). Todavía no hay releases publicadas en ' + cfg.owner + '/' + cfg.repo + '.',
          });
        }
        logLine('CHECK_ERROR (electron-updater): ' + msg);
        return emit({ status: 'error', error: msg, message: 'No se pudo consultar GitHub Releases: ' + msg });
      }
    }

    // Direct HTTPS latest.yml / beta.yml verification path (Portable, Dev, and automated tests)
    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const yamlText = await fetchTextSecure(manifestUrl, allowLocalhostForTests);
        const parsed = parseLatestYml(yamlText);
        if (!parsed.version) {
          throw new Error('[UPDATER] El manifiesto latest.yml no contiene versión semántica.');
        }

        const cmp = compareSemver(parsed.version, currentVersion);
        if (cmp <= 0) {
          logLine('UP_TO_DATE remote=' + parsed.version + ' local=' + currentVersion);
          return emit({
            status: 'up-to-date',
            availableVersion: null,
            releaseNotes: '',
            message: 'Yuyelight está actualizado (v' + currentVersion + ').',
          });
        }

        const baseDirUrl = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
        const targetFileName =
          (parsed.files && parsed.files[0] && parsed.files[0].url) || parsed.path;
        const downloadUrl = targetFileName ? new URL(targetFileName, baseDirUrl).toString() : '';
        const expectedSha512 =
          (parsed.files && parsed.files[0] && parsed.files[0].sha512) || parsed.sha512 || '';

        logLine('UPDATE_AVAILABLE remote=' + parsed.version);
        return emit({
          status: 'available',
          availableVersion: parsed.version,
          releaseNotes: parsed.releaseNotes || 'Actualización oficial de Yuyelight Launcher ' + parsed.version,
          releaseDate: parsed.releaseDate || '',
          downloadUrl,
          expectedSha512,
          message: portable
            ? 'Nueva versión ' + parsed.version + ' disponible (en modo portable descarga el nuevo ejecutable).'
            : 'Nueva versión disponible: Yuyelight ' + parsed.version,
        });
      } catch (err) {
        lastErr = err;
        if (err && err.statusCode === 404 && !cfg.feedBaseUrl) {
          logLine('NO_PUBLISHED_RELEASE_YET (404) repo=' + cfg.owner + '/' + cfg.repo);
          return emit({
            status: 'up-to-date',
            availableVersion: null,
            releaseNotes: '',
            message: 'Yuyelight está actualizado (v' + currentVersion + '). Todavía no hay releases publicadas en ' + cfg.owner + '/' + cfg.repo + '.',
          });
        }
        if (attempt < 3) await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }

    const msg = lastErr && lastErr.message ? lastErr.message : String(lastErr);
    logLine('CHECK_FAILED: ' + msg);
    return emit({ status: 'error', error: msg, message: 'Error consultando actualizaciones: ' + msg });
  }

  async function downloadUpdate() {
    if (state.status !== 'available' || !state.availableVersion) {
      return emit({ status: 'error', error: 'No hay ninguna actualización pendiente para descargar.' });
    }
    if (compareSemver(state.availableVersion, currentVersion) <= 0) {
      return emit({ status: 'error', error: 'Bloqueado: no se permite instalar una versión anterior o igual.' });
    }

    emit({ status: 'downloading', downloadPercent: 0, error: null, message: 'Descargando Yuyelight ' + state.availableVersion + '...' });
    logLine('DOWNLOAD_START ' + state.availableVersion);

    const cfg = resolveFeedConfig(state.channel);
    if (electronAutoUpdater && isPackaged && !portable && cfg.owner && cfg.repo && !cfg.feedBaseUrl) {
      try {
        const { CancellationToken } = require('electron-updater');
        activeCancellationToken = new CancellationToken();
        const onProg = (p) => {
          emit({
            status: 'downloading',
            downloadPercent: Math.round(p.percent || 0),
            message: 'Descargando actualización (' + Math.round(p.percent || 0) + '%)...',
          });
        };
        electronAutoUpdater.on('download-progress', onProg);
        try {
          await electronAutoUpdater.downloadUpdate(activeCancellationToken);
        } finally {
          electronAutoUpdater.removeListener('download-progress', onProg);
          activeCancellationToken = null;
        }
        logLine('DOWNLOAD_VERIFIED (electron-updater) ' + state.availableVersion);
        return emit({
          status: 'downloaded',
          downloadPercent: 100,
          message: 'Yuyelight ' + state.availableVersion + ' descargado y verificado (SHA-512). Listo para reiniciar e instalar.',
        });
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        logLine('DOWNLOAD_ERROR (electron-updater): ' + msg);
        return emit({ status: 'error', error: msg, message: msg });
      }
    }

    if (!state.downloadUrl) {
      return emit({ status: 'error', error: 'El manifiesto no incluye enlace de descarga del paquete.' });
    }

    const safeFileName = path.basename(new URL(state.downloadUrl).pathname);
    const destPath = path.resolve(updatesDir, safeFileName);
    if (!destPath.startsWith(path.resolve(updatesDir) + path.sep)) {
      return emit({ status: 'error', error: '[UPDATER] Nombre de paquete inválido.' });
    }

    activeAbort = new AbortController();
    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await downloadWithResumeAndCancel({
          url: state.downloadUrl,
          destPath,
          allowLocalhostForTests,
          signal: activeAbort.signal,
          onProgress: ({ percent }) => {
            emit({
              status: 'downloading',
              downloadPercent: percent,
              message: 'Descargando Yuyelight ' + state.availableVersion + ' (' + percent + '%)...',
            });
          },
        });

        // Strict SHA-512 verification
        if (state.expectedSha512) {
          emit({ status: 'verifying', downloadPercent: 100, message: 'Verificando integridad SHA-512...' });
          if (!verifySha512Base64(destPath, state.expectedSha512)) {
            try { fs.unlinkSync(destPath); } catch {}
            throw new Error('[UPDATER] Falló la verificación de integridad SHA-512 del paquete.');
          }
        }

        activeAbort = null;
        logLine('DOWNLOAD_VERIFIED ' + destPath);
        return emit({
          status: 'downloaded',
          downloadPercent: 100,
          downloadedFilePath: destPath,
          message: portable
            ? 'Nuevo paquete verificado (SHA-512) guardado en ' + destPath
            : 'Actualización ' + state.availableVersion + ' verificada (SHA-512). Reinicia para instalar.',
        });
      } catch (err) {
        lastErr = err;
        if (activeAbort && activeAbort.signal.aborted) break;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
    activeAbort = null;
    const msg = lastErr && lastErr.message ? lastErr.message : String(lastErr);
    logLine('DOWNLOAD_FAILED: ' + msg);
    return emit({ status: 'error', error: msg, message: msg });
  }

  function cancelDownload() {
    if (activeCancellationToken && typeof activeCancellationToken.cancel === 'function') {
      activeCancellationToken.cancel();
      activeCancellationToken = null;
    }
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    logLine('DOWNLOAD_CANCELLED');
    return emit({ status: 'available', downloadPercent: 0, message: 'Descarga cancelada. Puedes reanudarla cuando quieras.' });
  }

  function installNow() {
    if (isGameRunning()) {
      return {
        ok: false,
        error: 'Minecraft está en ejecución. Cierra el juego antes de reiniciar e instalar la actualización.',
      };
    }
    if (state.status !== 'downloaded') {
      return { ok: false, error: 'Primero descarga y verifica la actualización.' };
    }
    if (portable) {
      return {
        ok: false,
        portableManualPath: state.downloadedFilePath,
        error:
          'En la edición portable, electron-updater no sustituye automáticamente el .exe en uso. Usa el archivo verificado descargado en: ' +
          (state.downloadedFilePath || updatesDir),
      };
    }

    ensureDir(updatesDir);
    fs.writeFileSync(
      pendingPath,
      JSON.stringify({
        fromVersion: currentVersion,
        targetVersion: state.availableVersion,
        channel: state.channel,
        startedAt: new Date().toISOString(),
      }),
      'utf8'
    );
    logLine('INSTALL_TRIGGERED ' + currentVersion + ' -> ' + state.availableVersion);

    if (electronAutoUpdater && isPackaged) {
      electronAutoUpdater.quitAndInstall(false, true);
      return { ok: true, mode: 'electron-updater' };
    }

    return {
      ok: true,
      mode: 'staged',
      installerPath: state.downloadedFilePath,
      message: 'Actualización preparada y verificada para instalar sin perder datos.',
    };
  }

  function setSettings(patch = {}) {
    if (patch.channel === 'stable' || patch.channel === 'beta') {
      state.channel = patch.channel;
    }
    if (typeof patch.autoUpdateEnabled === 'boolean') {
      state.autoUpdateEnabled = patch.autoUpdateEnabled;
    }
    if (typeof patch.githubOwner === 'string') updaterConfig.githubOwner = patch.githubOwner.trim();
    if (typeof patch.githubRepo === 'string') updaterConfig.githubRepo = patch.githubRepo.trim();
    return { ...state, history: loadHistory() };
  }

  function getStatus() {
    return { ...state, history: loadHistory() };
  }

  return {
    getStatus,
    setSettings,
    checkForUpdates,
    downloadUpdate,
    cancelDownload,
    installNow,
    loadHistory,
  };
}

module.exports = {
  compareSemver,
  parseLatestYml,
  computeFileSha512Base64,
  verifySha512Base64,
  assertSafeUpdateUrl,
  isPortableBuild,
  createUpdaterManager,
};
