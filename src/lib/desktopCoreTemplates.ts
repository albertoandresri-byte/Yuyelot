/**
 * Modular CommonJS backend templates bundled inside the Yuyelight Desktop 1.2.0 Electron app:
 * - electron/updaterCore.cjs   (electron-updater + GitHub Releases + latest.yml + SHA-512 + history/rollback)
 * - electron/modpackCore.cjs   (independent modpack delta updater + 26-mod verifier + backup/restore)
 * - electron/addonsCore.cjs    (optional addons compatibility guard + safe install/uninstall)
 * - electron-builder.config.cjs (NSIS per-user + Portable x64 + env-driven GitHub Releases publish)
 */

export function buildElectronBuilderConfigCjs(): string {
  return `const owner = (process.env.YUYELIGHT_GH_OWNER || 'albertoandresri-byte').trim();
const repo = (process.env.YUYELIGHT_GH_REPO || 'yuyelot').trim();
const channel = (process.env.YUYELIGHT_UPDATE_CHANNEL || 'stable').trim().toLowerCase();

const publishConfig =
  owner && repo
    ? [
        {
          provider: 'github',
          owner,
          repo,
          releaseType: channel === 'beta' ? 'prerelease' : 'release',
        },
      ]
    : undefined;

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.yuyelight.launcher',
  productName: 'Yuyelight Launcher',
  directories: {
    output: 'dist',
  },
  files: ['electron/**/*', 'app/**/*', 'config/**/*', 'assets/**/*'],
  ...(publishConfig ? { publish: publishConfig } : {}),
  win: {
    signAndEditExecutable: false,
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Yuyelight Launcher',
    artifactName: 'Yuyelight-Launcher-Setup-\${version}-x64.\${ext}',
  },
  portable: {
    artifactName: 'Yuyelight-Launcher-Portable-\${version}-x64.\${ext}',
  },
};
`;
}

export function buildUpdaterCoreCjs(): string {
  return `const fs = require('fs');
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
    const na = /^\\d+$/.test(ia) ? Number(ia) : ia;
    const nb = /^\\d+$/.test(ib) ? Number(ib) : ib;
    if (na !== nb) return na > nb ? 1 : -1;
  }
  return 0;
}

/**
 * Minimal spec-compliant parser for electron-builder latest.yml / beta.yml
 */
function parseLatestYml(yamlText) {
  const lines = String(yamlText || '').split(/\\r?\\n/);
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
      if (/^\\s+/.test(rawLine) || rawLine.trim() === '') {
        noteLines.push(rawLine.replace(/^\\s{2}/, ''));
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
    result.releaseNotes = noteLines.join('\\n').trim();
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
      fs.appendFileSync(logPath, '[' + new Date().toISOString() + '] ' + text + '\\n', 'utf8');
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
      return cfg.feedBaseUrl.replace(/\\/+$/, '') + '/' + ymlName;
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
              ? info.releaseNotes.map((n) => n.note || '').join('\\n')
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
        if (/404|No published versions|Cannot find latest\.yml|Cannot find beta\.yml/i.test(msg)) {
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
`;
}

export function buildModpackCoreCjs(): string {
  return `const fs = require('fs');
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
`;
}

export function buildAddonsCoreCjs(): string {
  return `const fs = require('fs');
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
`;
}
