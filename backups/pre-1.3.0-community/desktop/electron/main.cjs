const { app, BrowserWindow, ipcMain, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const zlib = require('zlib');
const net = require('net');
const dns = require('dns');
const { execFile, spawn } = require('child_process');
const { Auth } = require('msmc');
const updaterCore = require('./updaterCore.cjs');
const modpackCore = require('./modpackCore.cjs');
const addonsCore = require('./addonsCore.cjs');
const downloadEngine = require('./downloadEngine.cjs');

let electronAutoUpdater = null;
try {
  electronAutoUpdater = require('electron-updater').autoUpdater;
} catch {
  electronAutoUpdater = null;
}

const APP_ROOT = path.resolve(__dirname, '..');
const PACK_CONFIG = JSON.parse(
  fs.readFileSync(path.join(APP_ROOT, 'config', 'pack.json'), 'utf8')
);
const UPDATER_FILE_CONFIG = fs.existsSync(path.join(APP_ROOT, 'config', 'updater.json'))
  ? JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'config', 'updater.json'), 'utf8'))
  : {};
const ADDONS_CATALOG = fs.existsSync(path.join(APP_ROOT, 'config', 'addons-catalog.json'))
  ? JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'config', 'addons-catalog.json'), 'utf8'))
  : [];

const LAUNCHER_VERSION =
  (app && typeof app.getVersion === 'function' && app.getVersion() && app.getVersion() !== '0.0.0'
    ? app.getVersion()
    : PACK_CONFIG.launcherVersion) || '1.2.0';

const BASE_DATA_DIR = path.join(app.getPath('appData'), '.yuyelight-launcher');
const MC_ROOT = path.join(BASE_DATA_DIR, 'minecraft');
const INSTANCE_DIR = path.join(BASE_DATA_DIR, 'instances', PACK_CONFIG.slug);
const MODS_DIR = path.join(INSTANCE_DIR, 'mods');
const BACKUPS_DIR = path.join(BASE_DATA_DIR, 'backups', PACK_CONFIG.slug);
const PREFS_FILE = path.join(BASE_DATA_DIR, 'user-prefs.json');
const MS_SESSION_ENC_FILE = path.join(BASE_DATA_DIR, 'ms-session.enc.json');
const LEGACY_MS_SESSION_FILE = path.join(BASE_DATA_DIR, 'ms-session.json');

let mainWindow = null;
let isLaunching = false;
let activeGameProcess = null;
let inMemoryRefreshToken = null;
let cachedRemoteModpack = null;
let updaterManager = null;

function isGameRunning() {
  return Boolean(activeGameProcess && !activeGameProcess.killed && activeGameProcess.exitCode === null);
}

function getEffectivePackManifest() {
  const state = modpackCore.loadModpackState(INSTANCE_DIR, PACK_CONFIG);
  return {
    ...PACK_CONFIG,
    packVersion: state.packVersion || PACK_CONFIG.packVersion,
    mods: Array.isArray(state.mods) && state.mods.length > 0 ? state.mods : PACK_CONFIG.mods,
  };
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function getFullServerAddress() {
  const host = String(PACK_CONFIG.serverIp || 'srv2270762.hstgr.cloud').trim();
  const port = String(PACK_CONFIG.serverPort || '25565').trim();
  return port ? host + ':' + port : host + ':25565';
}

/* =========================================================================
 * Priority 2: Spec-compliant uncompressed NBT generator for servers.dat
 * ========================================================================= */
function buildServersDatBuffer(serverName, serverAddress) {
  const chunks = [];
  const pushU16 = (v) => {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(v, 0);
    chunks.push(b);
  };
  const pushI32 = (v) => {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32BE(v, 0);
    chunks.push(b);
  };
  const pushStrPayload = (str) => {
    const utf8 = Buffer.from(String(str), 'utf8');
    pushU16(utf8.length);
    chunks.push(utf8);
  };
  const pushTag = (tagType, name) => {
    chunks.push(Buffer.from([tagType]));
    pushStrPayload(name);
  };

  // Root TAG_Compound("")
  pushTag(0x0a, '');
  // TAG_List("servers") of TAG_Compound (0x0a), length 1
  pushTag(0x09, 'servers');
  chunks.push(Buffer.from([0x0a]));
  pushI32(1);
  // Server compound entry
  pushTag(0x01, 'acceptTextures');
  chunks.push(Buffer.from([0x01]));
  pushTag(0x08, 'ip');
  pushStrPayload(serverAddress);
  pushTag(0x08, 'name');
  pushStrPayload(serverName);
  // TAG_End for entry compound & root compound
  chunks.push(Buffer.from([0x00, 0x00]));

  return Buffer.concat(chunks);
}

/* =========================================================================
 * Priority 5: Encrypted Microsoft session storage via Electron safeStorage
 * (Never persists refresh tokens in plaintext on disk)
 * ========================================================================= */
function isSafeStorageReady() {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function migrateLegacyPlaintextSession() {
  try {
    if (!fs.existsSync(LEGACY_MS_SESSION_FILE)) return;
    const raw = fs.readFileSync(LEGACY_MS_SESSION_FILE, 'utf8');
    // Immediately remove legacy plaintext file from disk
    try { fs.unlinkSync(LEGACY_MS_SESSION_FILE); } catch {}
    const parsed = JSON.parse(raw);
    if (parsed && parsed.name && parsed.uuid) {
      saveMsSession({
        name: parsed.name,
        uuid: parsed.uuid,
        refresh: parsed.refresh || null,
      });
    }
  } catch {
    try {
      if (fs.existsSync(LEGACY_MS_SESSION_FILE)) fs.unlinkSync(LEGACY_MS_SESSION_FILE);
    } catch {}
  }
}

function saveMsSession(session) {
  ensureDir(BASE_DATA_DIR);
  try {
    if (fs.existsSync(LEGACY_MS_SESSION_FILE)) fs.unlinkSync(LEGACY_MS_SESSION_FILE);
  } catch {}

  const refresh = session && session.refresh ? String(session.refresh) : null;
  const payload = {
    name: session.name,
    uuid: session.uuid,
    updatedAt: new Date().toISOString(),
  };

  if (refresh && isSafeStorageReady()) {
    const encrypted = safeStorage.encryptString(refresh);
    payload.storage = 'safeStorage';
    payload.encryptedRefresh = encrypted.toString('base64');
    inMemoryRefreshToken = null;
  } else {
    // Encryption unavailable: keep refresh token strictly in RAM, never on disk
    payload.storage = 'memory-only';
    inMemoryRefreshToken = refresh;
  }

  fs.writeFileSync(MS_SESSION_ENC_FILE, JSON.stringify(payload, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function loadMsSession() {
  migrateLegacyPlaintextSession();
  try {
    if (!fs.existsSync(MS_SESSION_ENC_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(MS_SESSION_ENC_FILE, 'utf8'));
    if (!parsed || !parsed.name || !parsed.uuid) return null;

    let refresh = null;
    if (parsed.storage === 'safeStorage' && parsed.encryptedRefresh) {
      if (!isSafeStorageReady()) {
        return { name: parsed.name, uuid: parsed.uuid, refresh: null, storage: 'locked' };
      }
      try {
        refresh = safeStorage.decryptString(Buffer.from(parsed.encryptedRefresh, 'base64'));
      } catch {
        refresh = null;
      }
    } else if (parsed.storage === 'memory-only') {
      refresh = inMemoryRefreshToken;
    }

    return {
      name: parsed.name,
      uuid: parsed.uuid,
      refresh,
      storage: parsed.storage || 'safeStorage',
    };
  } catch {
    return null;
  }
}

function clearMsSession() {
  inMemoryRefreshToken = null;
  try { if (fs.existsSync(MS_SESSION_ENC_FILE)) fs.unlinkSync(MS_SESSION_ENC_FILE); } catch {}
  try { if (fs.existsSync(LEGACY_MS_SESSION_FILE)) fs.unlinkSync(LEGACY_MS_SESSION_FILE); } catch {}
}

function verifyMojangProfile(accessToken) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      'https://api.minecraftservices.com/minecraft/profile',
      {
        headers: {
          Authorization: 'Bearer ' + accessToken,
          Accept: 'application/json',
          'User-Agent': 'YuyelightLauncher/1.0',
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            return reject(
              new Error(
                '[AUTH] Mojang rechazó la sesión (HTTP ' +
                  res.statusCode +
                  '). Asegúrate de que esta cuenta Microsoft posee Minecraft Java Edition.'
              )
            );
          }
          try {
            const parsed = JSON.parse(body);
            if (!parsed || !parsed.id || !parsed.name) {
              return reject(new Error('[AUTH] Perfil de Minecraft Java incompleto en Mojang.'));
            }
            resolve(parsed);
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(15000, () => {
      req.destroy(new Error('[AUTH] Tiempo de espera agotado verificando perfil en Mojang.'));
    });
    req.on('error', reject);
  });
}

async function authenticateMicrosoft(interactiveOnly = false) {
  const saved = loadMsSession();
  if (!interactiveOnly && saved && saved.refresh) {
    try {
      sendProgress('Verificando sesión de Microsoft', 'Renovando token cifrado de ' + (saved.name || 'tu cuenta') + '...', 90);
      const authManager = new Auth('select_account');
      const xboxManager = await authManager.refresh(saved.refresh);
      const token = await xboxManager.getMinecraft();
      if (token.isDemo && token.isDemo()) {
        throw new Error('[AUTH] Esta cuenta Microsoft no tiene una licencia oficial de Minecraft Java.');
      }
      const mclc = token.mclc(true);
      const liveProfile = await verifyMojangProfile(mclc.access_token);
      mclc.uuid = liveProfile.id;
      mclc.name = liveProfile.name;
      const refreshedToken = (mclc.meta && mclc.meta.refresh) || saved.refresh;
      saveMsSession({ name: mclc.name, uuid: mclc.uuid, refresh: refreshedToken });
      return mclc;
    } catch {
      clearMsSession();
    }
  }

  sendProgress('Iniciando sesión en Microsoft', 'Completa el acceso oficial con tu cuenta de Minecraft Java...', 91);
  const authManager = new Auth('select_account');
  const xboxManager = await authManager.launch('electron');
  const token = await xboxManager.getMinecraft();
  if (token.isDemo && token.isDemo()) {
    throw new Error('[AUTH] La cuenta Microsoft elegida no tiene Minecraft Java Edition comprado.');
  }
  const mclc = token.mclc(true);
  if (!mclc.access_token || mclc.access_token === '0') {
    throw new Error('[AUTH] Microsoft no devolvió un token válido de Minecraft.');
  }
  const liveProfile = await verifyMojangProfile(mclc.access_token);
  mclc.uuid = liveProfile.id;
  mclc.name = liveProfile.name;
  const refresh = (mclc.meta && mclc.meta.refresh) || (xboxManager.msToken && xboxManager.msToken.refresh_token);
  saveMsSession({ name: mclc.name, uuid: mclc.uuid, refresh });
  return mclc;
}

/* =========================================================================
 * Preferences (Priority 6: Official Microsoft mode enforced — no offline)
 * ========================================================================= */
function loadPrefs() {
  const defaults = {
    ramGb: PACK_CONFIG.recommendedRamGb || 4,
    authMode: 'microsoft',
    autoConnectServer: PACK_CONFIG.autoConnectServer !== false,
    updateChannel: UPDATER_FILE_CONFIG.channel === 'beta' ? 'beta' : 'stable',
    autoUpdateEnabled: UPDATER_FILE_CONFIG.autoUpdateEnabled !== false,
    githubOwner: UPDATER_FILE_CONFIG.githubOwner || 'albertoandresri-byte',
    githubRepo: UPDATER_FILE_CONFIG.githubRepo || 'yuyelot',
    modpackManifestUrl:
      UPDATER_FILE_CONFIG.modpackManifestUrl ||
      'https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json',
    theme: 'yuyelight',
  };
  const VALID_THEMES = new Set(['yuyelight', 'emerald', 'nether', 'glacial']);
  try {
    if (fs.existsSync(PREFS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'));
      return {
        ramGb: Math.max(2, Math.min(16, Number(parsed.ramGb) || defaults.ramGb)),
        authMode: 'microsoft',
        autoConnectServer: parsed.autoConnectServer !== false,
        updateChannel: parsed.updateChannel === 'beta' ? 'beta' : defaults.updateChannel,
        autoUpdateEnabled:
          parsed.autoUpdateEnabled != null ? Boolean(parsed.autoUpdateEnabled) : defaults.autoUpdateEnabled,
        githubOwner:
          typeof parsed.githubOwner === 'string' && parsed.githubOwner.trim()
            ? parsed.githubOwner.trim()
            : defaults.githubOwner,
        githubRepo:
          typeof parsed.githubRepo === 'string' && parsed.githubRepo.trim()
            ? parsed.githubRepo.trim()
            : defaults.githubRepo,
        modpackManifestUrl:
          typeof parsed.modpackManifestUrl === 'string' && parsed.modpackManifestUrl.trim()
            ? parsed.modpackManifestUrl.trim()
            : defaults.modpackManifestUrl,
        theme: typeof parsed.theme === 'string' && VALID_THEMES.has(parsed.theme) ? parsed.theme : defaults.theme,
      };
    }
  } catch {
    // ignore corrupted prefs
  }
  return defaults;
}

function savePrefs(patch) {
  ensureDir(BASE_DATA_DIR);
  const VALID_THEMES = new Set(['yuyelight', 'emerald', 'nether', 'glacial']);
  const current = loadPrefs();
  const merged = {
    ramGb: Math.max(2, Math.min(16, Number(patch && patch.ramGb != null ? patch.ramGb : current.ramGb) || 4)),
    authMode: 'microsoft',
    autoConnectServer:
      patch && patch.autoConnectServer != null ? Boolean(patch.autoConnectServer) : current.autoConnectServer,
    updateChannel:
      patch && (patch.updateChannel === 'stable' || patch.updateChannel === 'beta')
        ? patch.updateChannel
        : current.updateChannel,
    autoUpdateEnabled:
      patch && patch.autoUpdateEnabled != null ? Boolean(patch.autoUpdateEnabled) : current.autoUpdateEnabled,
    githubOwner:
      patch && typeof patch.githubOwner === 'string' ? patch.githubOwner.trim() : current.githubOwner,
    githubRepo:
      patch && typeof patch.githubRepo === 'string' ? patch.githubRepo.trim() : current.githubRepo,
    modpackManifestUrl:
      patch && typeof patch.modpackManifestUrl === 'string'
        ? patch.modpackManifestUrl.trim()
        : current.modpackManifestUrl,
    theme:
      patch && typeof patch.theme === 'string' && VALID_THEMES.has(patch.theme)
        ? patch.theme
        : current.theme || 'yuyelight',
  };
  fs.writeFileSync(PREFS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', payload);
  }
}

function getUpdater() {
  if (!updaterManager) {
    const prefs = loadPrefs();
    updaterManager = updaterCore.createUpdaterManager({
      currentVersion: LAUNCHER_VERSION,
      baseDataDir: BASE_DATA_DIR,
      updaterConfig: {
        ...UPDATER_FILE_CONFIG,
        channel: prefs.updateChannel,
        autoUpdateEnabled: prefs.autoUpdateEnabled,
        githubOwner: prefs.githubOwner || UPDATER_FILE_CONFIG.githubOwner || '',
        githubRepo: prefs.githubRepo || UPDATER_FILE_CONFIG.githubRepo || '',
      },
      isGameRunning,
      isPackaged: Boolean(app && app.isPackaged),
      electronAutoUpdater,
      onEvent: (status) => sendUpdateStatus(status),
    });
  }
  return updaterManager;
}

function sendProgress(stage, detail, percent, status = 'running') {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('launch-progress', {
      stage,
      detail,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      status,
    });
  }
}

/* =========================================================================
 * Priority 4: Integrity verification (size + SHA-1 / SHA-512) & downloads
 * ========================================================================= */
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
    return {
      ok: false,
      reason: 'size-mismatch',
      actualSize: stat.size,
      expectedSize,
    };
  }
  if (expected.sha1) {
    const actualSha1 = computeFileHash(filePath, 'sha1');
    if (actualSha1 !== String(expected.sha1).toLowerCase()) {
      return {
        ok: false,
        reason: 'sha1-mismatch',
        actualSize: stat.size,
        actualSha1,
        expectedSha1: String(expected.sha1).toLowerCase(),
      };
    }
  }
  if (expected.sha512) {
    const actualSha512 = computeFileHash(filePath, 'sha512');
    if (actualSha512 !== String(expected.sha512).toLowerCase()) {
      return {
        ok: false,
        reason: 'sha512-mismatch',
        actualSize: stat.size,
        actualSha512,
        expectedSha512: String(expected.sha512).toLowerCase(),
      };
    }
  }
  return { ok: true, actualSize: stat.size };
}

function fetchJson(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('[CONEXIÓN] Demasiadas redirecciones en ' + url));
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': 'YuyelightLauncher/1.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchJson(new URL(res.headers.location, url).toString(), redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('[CONEXIÓN] HTTP ' + res.statusCode + ' leyendo ' + url));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.setTimeout(20000, () => {
      req.destroy(new Error('[CONEXIÓN] Tiempo de espera agotado descargando metadatos de ' + url));
    });
    req.on('error', reject);
  });
}

async function downloadAndVerifyFile(url, destPath, expected = {}, retries = 3, options = {}) {
  return downloadEngine.downloadFileSafe({
    url,
    destPath,
    expected,
    provider: options.provider || 'HTTPS',
    fileName: options.fileName || path.basename(destPath),
    signal: options.signal,
    onProgress: options.onProgress,
    retries,
    allowLocalhostForTests: Boolean(options.allowLocalhostForTests),
  });
}

async function runPool(items, concurrency, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

/* =========================================================================
 * Priority 3: Pure-Node ZIP native library extractor (Windows x64 safe)
 * Supports STORE (0) and DEFLATE (8), honors extract.exclude, blocks Zip Slip
 * ========================================================================= */
function isNativeBinaryFile(entryName) {
  const lower = entryName.toLowerCase();
  if (process.platform === 'win32') return lower.endsWith('.dll');
  if (process.platform === 'darwin') return lower.endsWith('.dylib') || lower.endsWith('.jnilib');
  return lower.endsWith('.so') || /\.so\.[0-9.]+$/.test(lower);
}

function extractZipNatives(zipPath, targetDir, excludePrefixes = []) {
  const data = fs.readFileSync(zipPath);
  const resolvedTarget = path.resolve(targetDir);
  ensureDir(resolvedTarget);

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minEocd = Math.max(0, data.length - 65557);
  for (let i = data.length - 22; i >= minEocd; i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('[NATIVAS] Archivo ZIP nativo corrupto: ' + path.basename(zipPath));
  }

  const cdEntries = data.readUInt16LE(eocdOffset + 10);
  const cdOffset = data.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;
  let extractedCount = 0;

  for (let i = 0; i < cdEntries; i++) {
    if (cursor + 46 > data.length || data.readUInt32LE(cursor) !== 0x02014b50) {
      break;
    }
    const method = data.readUInt16LE(cursor + 10);
    const compressedSize = data.readUInt32LE(cursor + 20);
    const nameLen = data.readUInt16LE(cursor + 28);
    const extraLen = data.readUInt16LE(cursor + 30);
    const commentLen = data.readUInt16LE(cursor + 32);
    const localHeaderOffset = data.readUInt32LE(cursor + 42);
    const rawName = data.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    const normalizedName = rawName.replace(/\\/g, '/');
    if (
      !normalizedName ||
      normalizedName.endsWith('/') ||
      normalizedName.startsWith('META-INF/') ||
      normalizedName.includes('..') ||
      excludePrefixes.some((ex) => normalizedName.startsWith(ex))
    ) {
      continue;
    }

    if (!isNativeBinaryFile(normalizedName)) {
      continue;
    }

    // For Windows x64 LWJGL jars, avoid extracting arm64/x86 dlls if present in multi-arch jars
    if (process.platform === 'win32' && getMojangArch() === 'x64') {
      const lower = normalizedName.toLowerCase();
      if (lower.includes('/arm64/') || lower.includes('/x86/') || lower.includes('arm64.dll')) {
        continue;
      }
    }

    if (localHeaderOffset + 30 > data.length || data.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const lhNameLen = data.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = data.readUInt16LE(localHeaderOffset + 28);
    const payloadStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const payloadEnd = payloadStart + compressedSize;
    if (payloadEnd > data.length) continue;

    const compressed = data.subarray(payloadStart, payloadEnd);
    let content;
    if (method === 0) {
      content = compressed;
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressed);
    } else {
      continue;
    }

    // Flatten native binary into nativesDir root so -Djava.library.path finds it directly
    const safeBaseName = path.basename(normalizedName);
    if (!safeBaseName || safeBaseName === '.' || safeBaseName === '..') continue;
    const outPath = path.resolve(resolvedTarget, safeBaseName);
    if (!outPath.startsWith(resolvedTarget + path.sep)) {
      throw new Error('[NATIVAS] Ruta fuera de directorio detectada en ' + path.basename(zipPath));
    }
    fs.writeFileSync(outPath, content);
    extractedCount++;
  }

  return extractedCount;
}

function getMojangOsName() {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'osx';
  return 'linux';
}

function getMojangArch() {
  if (process.arch === 'arm64') return 'arm64';
  if (process.arch === 'ia32') return 'x86';
  return 'x64';
}

function rulesMatch(rules, features = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  const currentOs = getMojangOsName();
  const currentArch = getMojangArch();
  let allowed = false;
  for (const rule of rules) {
    let matches = true;
    if (rule.os) {
      if (rule.os.name && rule.os.name !== currentOs) matches = false;
      if (rule.os.arch && rule.os.arch !== currentArch) matches = false;
    }
    if (rule.features) {
      for (const [k, v] of Object.entries(rule.features)) {
        if (Boolean(features[k]) !== Boolean(v)) matches = false;
      }
    }
    if (matches) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

function isMatchingNativeArtifactName(libName) {
  if (!libName || !libName.includes(':natives-')) return { isNative: false, matchesCurrentArch: true };
  const osName = getMojangOsName();
  const arch = getMojangArch();
  const lower = libName.toLowerCase();
  const classifier = lower.split(':')[3] || '';
  if (!classifier.startsWith('natives-')) return { isNative: false, matchesCurrentArch: true };

  if (osName === 'windows') {
    if (!classifier.startsWith('natives-windows')) return { isNative: true, matchesCurrentArch: false };
    if (arch === 'x64') {
      return {
        isNative: true,
        matchesCurrentArch: classifier === 'natives-windows' || classifier === 'natives-windows-x64',
      };
    }
    return { isNative: true, matchesCurrentArch: classifier === 'natives-windows-' + arch };
  }
  if (osName === 'osx') {
    if (!classifier.startsWith('natives-macos') && !classifier.startsWith('natives-osx')) {
      return { isNative: true, matchesCurrentArch: false };
    }
    if (arch === 'arm64') {
      return { isNative: true, matchesCurrentArch: classifier.includes('arm64') };
    }
    return { isNative: true, matchesCurrentArch: !classifier.includes('arm64') };
  }
  if (!classifier.startsWith('natives-linux')) return { isNative: true, matchesCurrentArch: false };
  if (arch === 'x64') {
    return { isNative: true, matchesCurrentArch: classifier === 'natives-linux' || classifier === 'natives-linux-x64' };
  }
  return { isNative: true, matchesCurrentArch: classifier.includes(arch) };
}

function mavenNameToPath(name) {
  const parts = name.split(':');
  const group = parts[0].replace(/\./g, '/');
  const artifact = parts[1];
  const version = parts[2];
  let classifier = parts[3] || '';
  let ext = 'jar';
  if (classifier.includes('@')) {
    const split = classifier.split('@');
    classifier = split[0];
    ext = split[1];
  } else if (version.includes('@')) {
    const split = version.split('@');
    ext = split[1];
  }
  const cleanVersion = version.split('@')[0];
  const file = artifact + '-' + cleanVersion + (classifier ? '-' + classifier : '') + '.' + ext;
  return group + '/' + artifact + '/' + cleanVersion + '/' + file;
}

function mavenDedupeKey(name) {
  const parts = name.split(':');
  return parts[0] + ':' + parts[1] + ':' + (parts[3] || '');
}

function findExecutableRecursive(rootDir, targetFile, maxDepth = 4) {
  if (!fs.existsSync(rootDir) || maxDepth < 0) return null;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetFile.toLowerCase()) {
      return full;
    }
    if (entry.isDirectory()) {
      const nested = findExecutableRecursive(full, targetFile, maxDepth - 1);
      if (nested) return nested;
    }
  }
  return null;
}

function findExistingJava21() {
  const cachedDir = path.join(BASE_DATA_DIR, 'runtime', 'java21');
  const cachedJava = findExecutableRecursive(
    cachedDir,
    process.platform === 'win32' ? 'java.exe' : 'java',
    4
  );
  if (cachedJava) return cachedJava;

  const candidates = [];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || '';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    candidates.push(
      path.join(local, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime', 'java-runtime-delta', 'windows-x64', 'java-runtime-delta', 'bin', 'java.exe'),
      path.join(pf86, 'Minecraft Launcher', 'runtime', 'java-runtime-delta', 'windows-x64', 'java-runtime-delta', 'bin', 'java.exe'),
      path.join(pf, 'Eclipse Adoptium', 'jdk-21', 'bin', 'java.exe'),
      path.join(pf, 'Java', 'jdk-21', 'bin', 'java.exe')
    );
    for (const root of [path.join(pf, 'Eclipse Adoptium'), path.join(pf, 'Java'), path.join(local, 'Programs', 'Eclipse Adoptium')]) {
      if (fs.existsSync(root)) {
        for (const entry of fs.readdirSync(root)) {
          if (entry.includes('21')) {
            candidates.push(path.join(root, entry, 'bin', 'java.exe'));
          }
        }
      }
    }
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function runCommand(bin, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(stderr || stdout || err.message));
      }
      resolve(stdout || stderr || '');
    });
  });
}

async function ensureJava21() {
  const existing = findExistingJava21();
  if (existing) return existing;

  try {
    const verOut = await runCommand('java', ['-version'], BASE_DATA_DIR);
    if (verOut.includes('"21.') || verOut.includes(' 21.')) {
      return 'java';
    }
  } catch {
    // system java missing or older
  }

  if (process.platform !== 'win32') {
    throw new Error('[JAVA] Se requiere Java 21 para ejecutar Minecraft 1.21.1 + NeoForge ' + PACK_CONFIG.loaderVersion + '.');
  }

  const runtimeDir = path.join(BASE_DATA_DIR, 'runtime', 'java21');
  const zipPath = path.join(BASE_DATA_DIR, 'tmp', 'temurin-jre-21-win-x64.zip');
  ensureDir(runtimeDir);
  ensureDir(path.dirname(zipPath));

  sendProgress('Instalando Java 21 portátil', 'Descargando Eclipse Temurin 21 JRE (solo la primera vez)...', 40);
  await downloadAndVerifyFile(
    'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jre/hotspot/normal/eclipse?project=jdk',
    zipPath,
    {}
  );

  sendProgress('Instalando Java 21 portátil', 'Extrayendo entorno Java 21...', 44);
  try {
    await runCommand('tar', ['-xf', zipPath, '-C', runtimeDir], BASE_DATA_DIR);
  } catch {
    await runCommand(
      'powershell',
      ['-NoProfile', '-Command', 'Expand-Archive -Force -Path "' + zipPath + '" -DestinationPath "' + runtimeDir + '"'],
      BASE_DATA_DIR
    );
  }
  try { fs.unlinkSync(zipPath); } catch {}

  const extracted = findExecutableRecursive(runtimeDir, 'java.exe', 4);
  if (!extracted) {
    throw new Error('[JAVA] No se pudo preparar Java 21 portátil automáticamente.');
  }
  return extracted;
}

async function ensureVanillaMinecraft(mcVersion) {
  ensureDir(MC_ROOT);
  const versionDir = path.join(MC_ROOT, 'versions', mcVersion);
  const versionJsonPath = path.join(versionDir, mcVersion + '.json');
  const clientJarPath = path.join(versionDir, mcVersion + '.jar');
  const nativesDir = path.join(MC_ROOT, 'natives', mcVersion);
  ensureDir(versionDir);
  ensureDir(nativesDir);

  let baseJson;
  if (fs.existsSync(versionJsonPath)) {
    baseJson = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  } else {
    sendProgress('Descargando Minecraft ' + mcVersion, 'Consultando manifiesto oficial de Mojang...', 48);
    const manifest = await fetchJson('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
    const entry = (manifest.versions || []).find((v) => v.id === mcVersion);
    if (!entry) throw new Error('[CONEXIÓN] Versión de Minecraft no encontrada en Mojang: ' + mcVersion);
    baseJson = await fetchJson(entry.url);
    fs.writeFileSync(versionJsonPath, JSON.stringify(baseJson, null, 2), 'utf8');
  }

  // Client jar with size + SHA-1 verification
  if (baseJson.downloads && baseJson.downloads.client) {
    const cInfo = baseJson.downloads.client;
    if (!verifyFileIntegrity(clientJarPath, { size: cInfo.size, sha1: cInfo.sha1 }).ok) {
      sendProgress('Descargando Minecraft ' + mcVersion, 'Verificando cliente oficial ' + mcVersion + '.jar (SHA-1)...', 52);
      await downloadAndVerifyFile(cInfo.url, clientJarPath, { size: cInfo.size, sha1: cInfo.sha1 });
    }
  }

  // Vanilla libraries + Windows x64 native classifiers (modern & legacy)
  const osKey = getMojangOsName();
  const archBits = process.arch === 'ia32' ? '32' : '64';
  const libTasks = [];
  const nativeJarsToExtract = [];

  for (const lib of baseJson.libraries || []) {
    if (!rulesMatch(lib.rules)) continue;

    // 1. Primary artifact (includes modern LWJGL 3.3.3 :natives-windows jars)
    const art = lib.downloads && lib.downloads.artifact;
    if (art && art.url && art.path) {
      const nativeInfo = isMatchingNativeArtifactName(lib.name);
      if (nativeInfo.isNative && !nativeInfo.matchesCurrentArch) {
        continue;
      }
      const dest = path.join(MC_ROOT, 'libraries', art.path);
      if (!verifyFileIntegrity(dest, { size: art.size, sha1: art.sha1 }).ok) {
        libTasks.push({
          url: art.url,
          dest,
          size: art.size,
          sha1: art.sha1,
          name: path.basename(art.path),
        });
      }
      if (nativeInfo.isNative && nativeInfo.matchesCurrentArch) {
        nativeJarsToExtract.push({
          jarPath: dest,
          exclude: (lib.extract && lib.extract.exclude) || [],
        });
      }
    }

    // 2. Legacy Mojang manifest native classifiers (lib.natives[osKey] + lib.downloads.classifiers)
    if (lib.natives && lib.natives[osKey] && lib.downloads && lib.downloads.classifiers) {
      const classifierKey = String(lib.natives[osKey]).replace(/\$\{arch\}/g, archBits);
      const nativeArt = lib.downloads.classifiers[classifierKey];
      if (nativeArt && nativeArt.url && nativeArt.path) {
        const dest = path.join(MC_ROOT, 'libraries', nativeArt.path);
        if (!verifyFileIntegrity(dest, { size: nativeArt.size, sha1: nativeArt.sha1 }).ok) {
          libTasks.push({
            url: nativeArt.url,
            dest,
            size: nativeArt.size,
            sha1: nativeArt.sha1,
            name: path.basename(nativeArt.path),
          });
        }
        nativeJarsToExtract.push({
          jarPath: dest,
          exclude: (lib.extract && lib.extract.exclude) || [],
        });
      }
    }
  }

  if (libTasks.length > 0) {
    let done = 0;
    await runPool(libTasks, 10, async (t) => {
      await downloadAndVerifyFile(t.url, t.dest, { size: t.size, sha1: t.sha1 });
      done++;
      const pct = 53 + Math.round((done / libTasks.length) * 10);
      sendProgress('Verificando librerías SHA-1 (' + done + '/' + libTasks.length + ')', t.name, pct);
    });
  }

  // Extract verified Windows x64 native binaries (.dll) to MC_ROOT/natives/1.21.1
  if (nativeJarsToExtract.length > 0) {
    sendProgress('Extrayendo librerías nativas Windows x64', 'Preparando binarios nativos LWJGL en natives/' + mcVersion + '...', 63);
    for (const item of nativeJarsToExtract) {
      if (fs.existsSync(item.jarPath)) {
        extractZipNatives(item.jarPath, nativesDir, item.exclude);
      }
    }
  }

  // Asset index & objects with SHA-1 + size verification
  if (baseJson.assetIndex && baseJson.assetIndex.url) {
    const indexesDir = path.join(MC_ROOT, 'assets', 'indexes');
    ensureDir(indexesDir);
    const indexPath = path.join(indexesDir, baseJson.assetIndex.id + '.json');
    if (!verifyFileIntegrity(indexPath, { size: baseJson.assetIndex.size, sha1: baseJson.assetIndex.sha1 }).ok) {
      sendProgress('Descargando recursos de Minecraft', 'Índice oficial de sonidos y texturas (SHA-1)...', 64);
      await downloadAndVerifyFile(baseJson.assetIndex.url, indexPath, {
        size: baseJson.assetIndex.size,
        sha1: baseJson.assetIndex.sha1,
      });
    }
    const indexJson = JSON.parse(fs.readFileSync(indexPath, 'utf8'));

    const assetTasks = [];
    for (const obj of Object.values(indexJson.objects || {})) {
      const prefix = obj.hash.slice(0, 2);
      const dest = path.join(MC_ROOT, 'assets', 'objects', prefix, obj.hash);
      if (!verifyFileIntegrity(dest, { size: obj.size, sha1: obj.hash }).ok) {
        assetTasks.push({
          url: 'https://resources.download.minecraft.net/' + prefix + '/' + obj.hash,
          dest,
          size: obj.size,
          sha1: obj.hash,
        });
      }
    }
    if (assetTasks.length > 0) {
      let done = 0;
      await runPool(assetTasks, 16, async (t) => {
        await downloadAndVerifyFile(t.url, t.dest, { size: t.size, sha1: t.sha1 });
        done++;
        if (done % 25 === 0 || done === assetTasks.length) {
          const pct = 65 + Math.round((done / assetTasks.length) * 14);
          sendProgress('Descargando y verificando recursos (' + done + '/' + assetTasks.length + ')', 'Texturas y sonidos de Minecraft (SHA-1)...', pct);
        }
      });
    }
  }

  return baseJson;
}

function hasPatchedSrgClientJar() {
  const mcClientDir = path.join(MC_ROOT, 'libraries', 'net', 'minecraft', 'client');
  if (!fs.existsSync(mcClientDir)) return false;
  if (findExecutableRecursive(mcClientDir, 'client-' + PACK_CONFIG.minecraftVersion + '-20240808.144430-srg.jar', 3)) {
    return true;
  }
  return fs.readdirSync(mcClientDir).some((d) => {
    const sub = path.join(mcClientDir, d);
    return fs.statSync(sub).isDirectory() && fs.readdirSync(sub).some((f) => f.endsWith('-srg.jar'));
  });
}

async function ensureNeoForgeInstalled(javaBin) {
  if (PACK_CONFIG.loader !== 'NeoForge' || !PACK_CONFIG.loaderVersion) return null;

  const loaderId = PACK_CONFIG.loaderId;
  const versionJsonPath = path.join(MC_ROOT, 'versions', loaderId, loaderId + '.json');

  if (!fs.existsSync(versionJsonPath) || !hasPatchedSrgClientJar()) {
    ensureDir(MC_ROOT);
    const profilesPath = path.join(MC_ROOT, 'launcher_profiles.json');
    if (!fs.existsSync(profilesPath)) {
      fs.writeFileSync(profilesPath, JSON.stringify({ profiles: {}, version: 3 }, null, 2));
    }

    const installerUrl =
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/' +
      PACK_CONFIG.loaderVersion +
      '/neoforge-' +
      PACK_CONFIG.loaderVersion +
      '-installer.jar';
    const installerJar = path.join(BASE_DATA_DIR, 'tmp', 'neoforge-' + PACK_CONFIG.loaderVersion + '-installer.jar');

    sendProgress('Instalando NeoForge ' + PACK_CONFIG.loaderVersion, 'Descargando instalador oficial...', 80);
    await downloadAndVerifyFile(installerUrl, installerJar, {});

    sendProgress('Instalando NeoForge ' + PACK_CONFIG.loaderVersion, 'Parcheando librerías de Minecraft ' + PACK_CONFIG.minecraftVersion + ' (puede tardar ~30s)...', 84);
    try {
      await runCommand(javaBin, ['-jar', installerJar, '--installClient', MC_ROOT], BASE_DATA_DIR);
    } catch (err) {
      throw new Error('[NEOFORGE] Error instalando NeoForge ' + PACK_CONFIG.loaderVersion + ': ' + (err.message || err));
    }
  }

  if (!fs.existsSync(versionJsonPath)) {
    throw new Error('[NEOFORGE] No se encontró el perfil ' + loaderId + '.json tras la instalación.');
  }

  const customJson = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));

  // Ensure every NeoForge library in version.json is present and verified by size + SHA-1
  const missingNfLibs = [];
  for (const lib of customJson.libraries || []) {
    if (!rulesMatch(lib.rules)) continue;
    const art = lib.downloads && lib.downloads.artifact;
    if (art && art.url && art.path) {
      const dest = path.join(MC_ROOT, 'libraries', art.path);
      if (!verifyFileIntegrity(dest, { size: art.size, sha1: art.sha1 }).ok) {
        missingNfLibs.push({
          url: art.url,
          dest,
          size: art.size,
          sha1: art.sha1,
          name: path.basename(art.path),
        });
      }
    }
  }
  if (missingNfLibs.length > 0) {
    let done = 0;
    await runPool(missingNfLibs, 8, async (t) => {
      await downloadAndVerifyFile(t.url, t.dest, { size: t.size, sha1: t.sha1 });
      done++;
      sendProgress('Verificando librerías NeoForge SHA-1 (' + done + '/' + missingNfLibs.length + ')', t.name, 88);
    });
  }

  return customJson;
}

function expandArgsList(list, features, vars) {
  const out = [];
  for (const entry of list || []) {
    if (typeof entry === 'string') {
      out.push(substituteVars(entry, vars));
    } else if (entry && typeof entry === 'object' && rulesMatch(entry.rules, features)) {
      const vals = Array.isArray(entry.value) ? entry.value : [entry.value];
      for (const v of vals) {
        if (typeof v === 'string') out.push(substituteVars(v, vars));
      }
    }
  }
  return out;
}

function substituteVars(str, vars) {
  return str.replace(/\$\{([^}]+)\}/g, (match, key) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
  });
}

function buildLaunchArguments(baseJson, customJson, auth, prefs, fullAddress) {
  const libDir = path.join(MC_ROOT, 'libraries');
  const nativesDir = path.join(MC_ROOT, 'natives', baseJson.id);
  ensureDir(nativesDir);

  // Merge libraries: NeoForge customJson takes priority over Vanilla baseJson
  const seenKeys = new Set();
  const cpEntries = [];
  const orderedLibs = [...((customJson && customJson.libraries) || []), ...(baseJson.libraries || [])];

  for (const lib of orderedLibs) {
    if (!rulesMatch(lib.rules)) continue;
    const nativeInfo = isMatchingNativeArtifactName(lib.name);
    if (nativeInfo.isNative && !nativeInfo.matchesCurrentArch) continue;

    const key = lib.name ? mavenDedupeKey(lib.name) : null;
    if (key && seenKeys.has(key)) continue;

    let relPath = lib.downloads && lib.downloads.artifact && lib.downloads.artifact.path;
    if (!relPath && lib.name) {
      relPath = mavenNameToPath(lib.name);
    }
    if (!relPath) continue;

    const fullPath = path.join(libDir, relPath);
    if (fs.existsSync(fullPath)) {
      if (key) seenKeys.add(key);
      cpEntries.push(fullPath);
    }
  }

  const mainClass = (customJson && customJson.mainClass) || baseJson.mainClass;
  const isBootstrapLauncher = mainClass === 'cpw.mods.bootstraplauncher.BootstrapLauncher';

  // Vanilla needs 1.21.1.jar on -cp; NeoForge BootstrapLauncher loads patched SRG jar via FML
  if (!isBootstrapLauncher) {
    const clientJar = path.join(MC_ROOT, 'versions', baseJson.id, baseJson.id + '.jar');
    if (fs.existsSync(clientJar)) cpEntries.push(clientJar);
  }

  const versionName = (customJson && customJson.id) || baseJson.id;
  const wantQuickPlay = Boolean(prefs.autoConnectServer);
  const features = {
    is_quick_play_multiplayer: wantQuickPlay,
  };

  const vars = {
    natives_directory: nativesDir,
    launcher_name: 'YuyelightLauncher',
    launcher_version: PACK_CONFIG.packVersion || '1.0.0',
    classpath: cpEntries.join(path.delimiter),
    library_directory: libDir,
    classpath_separator: path.delimiter,
    version_name: versionName,
    auth_player_name: auth.name,
    game_directory: INSTANCE_DIR,
    assets_root: path.join(MC_ROOT, 'assets'),
    assets_index_name: (baseJson.assetIndex && baseJson.assetIndex.id) || baseJson.assets || baseJson.id,
    auth_uuid: auth.uuid,
    auth_access_token: auth.access_token || '0',
    clientid: '0',
    auth_xuid: (auth.meta && auth.meta.xuid) || '0',
    user_type: (auth.meta && auth.meta.type) || 'msa',
    version_type: 'release',
    user_properties: '{}',
    quickPlayMultiplayer: fullAddress,
  };

  const baseJvm = expandArgsList(baseJson.arguments && baseJson.arguments.jvm, features, vars);
  const customJvm = expandArgsList(customJson && customJson.arguments && customJson.arguments.jvm, features, vars);
  const baseGame = expandArgsList(baseJson.arguments && baseJson.arguments.game, features, vars);
  const customGame = expandArgsList(customJson && customJson.arguments && customJson.arguments.game, features, vars);

  const mergedGameArgs = [...baseGame, ...customGame];
  if (wantQuickPlay) {
    const qpIdx = mergedGameArgs.indexOf('--quickPlayMultiplayer');
    if (qpIdx === -1) {
      mergedGameArgs.push('--quickPlayMultiplayer', fullAddress);
    } else {
      mergedGameArgs[qpIdx + 1] = fullAddress;
    }
  }

  const ramGb = Math.max(2, Math.min(16, Number(prefs.ramGb) || 4));
  const finalArgs = [
    '-Xms2G',
    '-Xmx' + ramGb + 'G',
    ...baseJvm,
    ...customJvm,
    mainClass,
    ...mergedGameArgs,
  ];

  return finalArgs;
}

/* =========================================================================
 * Priority 7: Modpack manifest verification (26 mods + size + SHA-1/SHA-512)
 * ========================================================================= */
function verifyModpackManifest() {
  return modpackCore.verifyModpackManifest(INSTANCE_DIR, getEffectivePackManifest());
}

async function syncAllModsAndConfigs() {
  ensureDir(INSTANCE_DIR);
  ensureDir(MODS_DIR);

  // Reuse already-downloaded mods if instance slug changed from legacy homestead-colonies
  const legacyModsDir = path.join(BASE_DATA_DIR, 'instances', 'homestead-colonies', 'mods');
  if (legacyModsDir !== MODS_DIR && fs.existsSync(legacyModsDir)) {
    for (const file of fs.readdirSync(legacyModsDir)) {
      const src = path.join(legacyModsDir, file);
      const dst = path.join(MODS_DIR, file);
      if (fs.statSync(src).isFile() && !fs.existsSync(dst)) {
        try { fs.copyFileSync(src, dst); } catch {}
      }
    }
  }

  // Priority 2: Always generate servers.dat from real PACK_CONFIG (srv2270762.hstgr.cloud:25565)
  const fullAddress = getFullServerAddress();
  const serversDatBuf = buildServersDatBuffer(PACK_CONFIG.serverName || 'Yuyelight', fullAddress);
  fs.writeFileSync(path.join(INSTANCE_DIR, 'servers.dat'), serversDatBuf);

  // Preserve user options.txt and worlds/configs — only seed options.txt if missing
  const bundledOptions = path.join(APP_ROOT, 'assets', 'options.txt');
  const destOptions = path.join(INSTANCE_DIR, 'options.txt');
  if (fs.existsSync(bundledOptions) && !fs.existsSync(destOptions)) {
    fs.copyFileSync(bundledOptions, destOptions);
  }

  const localOverrides = path.join(APP_ROOT, 'assets', 'overrides');
  if (fs.existsSync(localOverrides)) {
    fs.cpSync(localOverrides, INSTANCE_DIR, { recursive: true, force: false });
  }

  // Download and verify all official mods by size + SHA-1/SHA-512
  const activeManifest = getEffectivePackManifest();
  const mods = activeManifest.mods || [];
  for (let i = 0; i < mods.length; i++) {
    const mod = mods[i];
    const targetFolder = path.join(INSTANCE_DIR, mod.folder || 'mods');
    const targetFile = path.join(targetFolder, mod.fileName);
    const pct = 4 + Math.round(((i + 1) / Math.max(1, mods.length)) * 32);
    const expected = { size: mod.sizeBytes, sha1: mod.sha1, sha512: mod.sha512 };

    const check = verifyFileIntegrity(targetFile, expected);
    if (check.ok) {
      sendProgress('Mods verificados SHA-1 (' + (i + 1) + '/' + mods.length + ')', mod.name, pct);
      continue;
    }

    if (mod.downloadUrl) {
      const verb = check.reason === 'missing' ? 'Descargando mod' : 'Reparando mod';
      sendProgress(verb + ' (' + (i + 1) + '/' + mods.length + ')', mod.name + ' — ' + mod.fileName, pct);
      await downloadAndVerifyFile(mod.downloadUrl, targetFile, expected);
    }
  }

  // Final manifest verification check (26/26 exact match)
  const manifestCheck = verifyModpackManifest();
  if (!manifestCheck.ok) {
    const details = [
      manifestCheck.missing.length ? 'faltan ' + manifestCheck.missing.length : '',
      manifestCheck.corrupted.length ? 'corruptos ' + manifestCheck.corrupted.length : '',
    ].filter(Boolean).join(', ');
    throw new Error(
      '[MODPACK] No coinciden los ' +
        manifestCheck.totalCount +
        ' mods del manifiesto (' +
        details +
        ').'
    );
  }
}

/* =========================================================================
 * Priority 8: Full System Diagnostics (Java, Auth, NeoForge, Modpack, Server)
 * ========================================================================= */
function testTcpConnection(host, port, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port: Number(port) || 25565 });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch {}
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      finish({ ok: true, latencyMs: Date.now() - start });
    });
    socket.on('timeout', () => {
      finish({ ok: false, error: 'Tiempo agotado conectando a ' + host + ':' + port });
    });
    socket.on('error', (err) => {
      finish({ ok: false, error: err.code ? err.code + ': ' + err.message : err.message });
    });
  });
}

async function runSystemDiagnostics() {
  const checks = [];

  // 1. Java 21
  try {
    let javaBin = findExistingJava21();
    if (!javaBin) javaBin = 'java';
    const verOut = await runCommand(javaBin, ['-version'], BASE_DATA_DIR);
    const firstLine = (verOut.split(/\r?\n/).find((l) => l.trim()) || '').trim();
    const isJava21 = verOut.includes('"21.') || verOut.includes(' 21.');
    checks.push({
      id: 'java',
      label: 'Entorno Java 21',
      status: isJava21 ? 'ok' : 'warn',
      detail: isJava21
        ? firstLine + ' (' + javaBin + ')'
        : 'Se detectó ' + (firstLine || 'versión distinta') + '. Al pulsar Jugar se instalará Java 21 portátil.',
    });
  } catch {
    checks.push({
      id: 'java',
      label: 'Entorno Java 21',
      status: 'warn',
      detail: 'Java 21 aún no instalado; se descargará Eclipse Temurin 21 portátil automáticamente al pulsar Jugar.',
    });
  }

  // 2. Microsoft Auth + Electron safeStorage
  const encReady = isSafeStorageReady();
  const session = loadMsSession();
  checks.push({
    id: 'auth',
    label: 'Autenticación Microsoft y safeStorage',
    status: encReady && session && session.refresh ? 'ok' : encReady ? 'warn' : 'error',
    detail: !encReady
      ? 'safeStorage del sistema operativo no disponible; los tokens solo se mantienen en memoria RAM.'
      : session && session.refresh
        ? 'Sesión oficial activa como ' + session.name + ' (token cifrado con safeStorage).'
        : 'safeStorage activo. Inicia sesión con tu cuenta oficial de Microsoft en Ajustes o al pulsar Jugar.',
  });

  // 3. NeoForge 21.1.268 + Natives Windows x64
  const nfJsonPath = path.join(MC_ROOT, 'versions', PACK_CONFIG.loaderId, PACK_CONFIG.loaderId + '.json');
  const hasNf = fs.existsSync(nfJsonPath) && hasPatchedSrgClientJar();
  const nativesDir = path.join(MC_ROOT, 'natives', PACK_CONFIG.minecraftVersion);
  const nativeCount = fs.existsSync(nativesDir)
    ? fs.readdirSync(nativesDir).filter((f) => isNativeBinaryFile(f)).length
    : 0;
  checks.push({
    id: 'neoforge',
    label: 'NeoForge ' + PACK_CONFIG.loaderVersion + ' y nativas x64',
    status: hasNf && nativeCount > 0 ? 'ok' : 'warn',
    detail: hasNf
      ? PACK_CONFIG.loaderId + ' instalado · ' + nativeCount + ' binarios nativos extraídos.'
      : 'Pendiente de primera instalación (' + PACK_CONFIG.loaderId + ' para Minecraft ' + PACK_CONFIG.minecraftVersion + ').',
  });

  // 4. Modpack 26 mods SHA-1
  const mp = verifyModpackManifest();
  const extraHint = mp.extraFiles.length > 0 ? ' · Aviso: ' + mp.extraFiles.length + ' .jar adicionales en mods/' : '';
  checks.push({
    id: 'modpack',
    label: 'Integridad Modpack (' + mp.totalCount + ' mods SHA-1)',
    status: mp.ok ? 'ok' : mp.verifiedCount === 0 ? 'warn' : 'error',
    detail: mp.ok
      ? mp.verifiedCount + '/' + mp.totalCount + ' mods verificados por tamaño y SHA-1.' + extraHint
      : mp.verifiedCount + '/' + mp.totalCount + ' verificados (faltan ' + mp.missing.length + ', corruptos ' + mp.corrupted.length + ').' + extraHint,
  });

  // 5. Server DNS + TCP Connection (srv2270762.hstgr.cloud:25565)
  const host = PACK_CONFIG.serverIp;
  const port = Number(PACK_CONFIG.serverPort || 25565);
  try {
    const resolved = await dns.promises.lookup(host);
    const tcp = await testTcpConnection(host, port, 4500);
    checks.push({
      id: 'connection',
      label: 'Conexión a ' + host + ':' + port,
      status: tcp.ok ? 'ok' : 'error',
      detail: tcp.ok
        ? 'Servidor accesible (' + resolved.address + ') · latencia TCP ' + tcp.latencyMs + ' ms.'
        : 'DNS resuelto (' + resolved.address + '), pero falló la conexión TCP: ' + tcp.error,
    });
  } catch (err) {
    checks.push({
      id: 'connection',
      label: 'Conexión a ' + host + ':' + port,
      status: 'error',
      detail: 'No se pudo resolver DNS para ' + host + ': ' + (err.message || err),
    });
  }

  return {
    timestamp: new Date().toISOString(),
    serverAddress: getFullServerAddress(),
    minecraftVersion: PACK_CONFIG.minecraftVersion,
    loaderId: PACK_CONFIG.loaderId,
    checks,
  };
}

function classifyLaunchError(err) {
  const raw = err && err.message ? String(err.message) : String(err);
  if (/^\[(JAVA|AUTH|NEOFORGE|MODPACK|NATIVAS|INTEGRIDAD|CONEXIÓN)\]/.test(raw)) {
    return raw;
  }
  const lower = raw.toLowerCase();
  if (lower.includes('java') || lower.includes('enoent') || lower.includes('jvm')) {
    return '[JAVA] ' + raw;
  }
  if (lower.includes('microsoft') || lower.includes('xbox') || lower.includes('mojang') || lower.includes('token') || lower.includes('auth')) {
    return '[AUTH] ' + raw;
  }
  if (lower.includes('neoforge') || lower.includes('fml') || lower.includes('bootstraplauncher')) {
    return '[NEOFORGE] ' + raw;
  }
  if (lower.includes('econn') || lower.includes('enotfound') || lower.includes('etimedout') || lower.includes('socket') || lower.includes('http ')) {
    return '[CONEXIÓN] ' + raw;
  }
  return raw;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 780,
    minWidth: 1024,
    minHeight: 660,
    frame: false,
    backgroundColor: '#0F0C16',
    title: 'Yuyelight Launcher',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(APP_ROOT, 'app', 'index.html'));
}

app.whenReady().then(() => {
  migrateLegacyPlaintextSession();
  createWindow();
  const prefs = loadPrefs();
  if (prefs.autoUpdateEnabled) {
    setTimeout(() => {
      getUpdater().checkForUpdates().catch(() => {});
    }, 1500);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.on('window-action', (_event, action) => {
  if (!mainWindow) return;
  if (action === 'minimize') mainWindow.minimize();
  if (action === 'maximize') {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  }
  if (action === 'close') mainWindow.close();
});

ipcMain.handle('get-state', () => {
  const loaderInstalled = fs.existsSync(
    path.join(MC_ROOT, 'versions', PACK_CONFIG.loaderId, PACK_CONFIG.loaderId + '.json')
  );
  const msSession = loadMsSession();
  const effectivePack = getEffectivePackManifest();
  const manifest = modpackCore.verifyModpackManifest(INSTANCE_DIR, effectivePack);
  return {
    config: {
      ...PACK_CONFIG,
      launcherVersion: LAUNCHER_VERSION,
      packVersion: effectivePack.packVersion,
    },
    prefs: loadPrefs(),
    msAccount: msSession
      ? { name: msSession.name, uuid: msSession.uuid, storage: msSession.storage }
      : null,
    safeStorageAvailable: isSafeStorageReady(),
    mods: manifest.items,
    modpackSummary: {
      ok: manifest.ok,
      packVersion: effectivePack.packVersion,
      verifiedCount: manifest.verifiedCount,
      totalCount: manifest.totalCount,
      extraFiles: manifest.extraFiles,
    },
    modpackBackups: modpackCore.listModpackBackups(BACKUPS_DIR),
    updater: getUpdater().getStatus(),
    addons: addonsCore.listAddonsWithStatus(INSTANCE_DIR, ADDONS_CATALOG, effectivePack),
    loaderInstalled,
    instanceDir: INSTANCE_DIR,
    isLaunching,
    isGameRunning: isGameRunning(),
  };
});

ipcMain.handle('save-prefs', (_event, patch) => {
  const saved = savePrefs(patch);
  getUpdater().setSettings({
    channel: saved.updateChannel,
    autoUpdateEnabled: saved.autoUpdateEnabled,
    githubOwner: saved.githubOwner,
    githubRepo: saved.githubRepo,
  });
  return saved;
});

ipcMain.handle('login-microsoft', async () => {
  try {
    const auth = await authenticateMicrosoft(true);
    savePrefs({ authMode: 'microsoft' });
    sendProgress('Cuenta Microsoft conectada', 'Sesión oficial cifrada activa como ' + auth.name, 0, 'idle');
    return { ok: true, name: auth.name };
  } catch (err) {
    const msg = classifyLaunchError(err);
    sendProgress('Error al iniciar sesión en Microsoft', msg, 0, 'error');
    return { ok: false, error: msg };
  }
});

ipcMain.handle('logout-microsoft', () => {
  clearMsSession();
  return { ok: true };
});

ipcMain.handle('verify-modpack', () => {
  return verifyModpackManifest();
});

ipcMain.handle('repair-modpack', async () => {
  if (isGameRunning()) {
    return { ok: false, error: 'Cierra Minecraft antes de verificar o reparar los mods.' };
  }
  try {
    await syncAllModsAndConfigs();
    const summary = verifyModpackManifest();
    sendProgress(
      'Modpack verificado',
      summary.verifiedCount + '/' + summary.totalCount + ' mods oficiales verificados (SHA-1) desde config/pack.json.',
      100,
      'idle'
    );
    return { ok: true, summary };
  } catch (err) {
    const msg = classifyLaunchError(err);
    sendProgress('Error reparando modpack', msg, 0, 'error');
    return { ok: false, error: msg };
  }
});

ipcMain.handle('check-modpack-update', async (_event, customUrl) => {
  const prefs = loadPrefs();
  const manifestUrl = String(customUrl || prefs.modpackManifestUrl || UPDATER_FILE_CONFIG.modpackManifestUrl || '').trim();
  const currentManifest = getEffectivePackManifest();
  if (!manifestUrl) {
    const summary = verifyModpackManifest();
    return {
      ok: true,
      configured: false,
      usingLocalManifest: true,
      updateAvailable: false,
      currentVersion: currentManifest.packVersion,
      summary,
      message:
        'Usando manifiesto local config/pack.json — Homestead Colonies v' +
        currentManifest.packVersion +
        ' (' +
        summary.verifiedCount +
        '/' +
        summary.totalCount +
        ' mods verificados SHA-1).',
    };
  }
  try {
    updaterCore.assertSafeUpdateUrl(manifestUrl, false);
    const remote = await fetchJson(manifestUrl);
    if (!remote || !remote.packVersion || !Array.isArray(remote.mods)) {
      throw new Error('[MODPACK] El manifiesto remoto no es válido.');
    }
    cachedRemoteModpack = remote;
    const diff = modpackCore.computeModpackDiff(currentManifest, remote, INSTANCE_DIR);
    const cmp = updaterCore.compareSemver(remote.packVersion, currentManifest.packVersion);
    return {
      ok: true,
      configured: true,
      updateAvailable: cmp > 0 || diff.hasChanges,
      currentVersion: currentManifest.packVersion,
      targetVersion: remote.packVersion,
      releaseNotes: remote.releaseNotes || '',
      diff,
    };
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    if (/HTTP 404/i.test(errMsg)) {
      const summary = verifyModpackManifest();
      return {
        ok: true,
        configured: true,
        usingLocalManifest: true,
        updateAvailable: false,
        currentVersion: currentManifest.packVersion,
        summary,
        message:
          'Usando manifiesto local config/pack.json (v' +
          currentManifest.packVersion +
          ') hasta que modpack-manifest.json esté publicado en main (' +
          summary.verifiedCount +
          '/' +
          summary.totalCount +
          ' mods verificados SHA-1).',
      };
    }
    return { ok: false, error: errMsg };
  }
});

ipcMain.handle('apply-modpack-update', async (_event, customUrl) => {
  if (isGameRunning()) {
    return { ok: false, error: 'Cierra Minecraft antes de actualizar el modpack.' };
  }
  try {
    const prefs = loadPrefs();
    const manifestUrl = String(customUrl || prefs.modpackManifestUrl || UPDATER_FILE_CONFIG.modpackManifestUrl || '').trim();
    let targetManifest = cachedRemoteModpack;
    if (!targetManifest && manifestUrl) {
      updaterCore.assertSafeUpdateUrl(manifestUrl, false);
      targetManifest = await fetchJson(manifestUrl);
    }
    if (!targetManifest) {
      return { ok: false, error: 'No hay ninguna actualización del modpack pendiente.' };
    }
    const result = await modpackCore.applyModpackUpdate({
      instanceDir: INSTANCE_DIR,
      backupsRoot: BACKUPS_DIR,
      currentManifest: getEffectivePackManifest(),
      targetManifest,
      downloadAndVerifyFn: (url, dest, expected) => downloadAndVerifyFile(url, dest, expected),
      onProgress: (stage, detail, pct) => sendProgress(stage, detail, pct, pct >= 100 ? 'idle' : 'running'),
    });
    if (result.ok) cachedRemoteModpack = null;
    return result;
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('list-modpack-backups', () => {
  return modpackCore.listModpackBackups(BACKUPS_DIR);
});

ipcMain.handle('restore-modpack-backup', (_event, backupId) => {
  if (isGameRunning()) {
    return { ok: false, error: 'Cierra Minecraft antes de restaurar una copia del modpack.' };
  }
  try {
    return modpackCore.restoreModpackBackup(INSTANCE_DIR, BACKUPS_DIR, backupId);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

let activeAddonAbort = null;

ipcMain.handle('get-addons-catalog', () => {
  return addonsCore.listAddonsWithStatus(INSTANCE_DIR, ADDONS_CATALOG, getEffectivePackManifest());
});

ipcMain.handle('search-addons', async (_event, payload = {}) => {
  const provider = String(payload.provider || 'modrinth').toLowerCase();
  const query = String(payload.query || '').trim();
  const pack = getEffectivePackManifest();
  try {
    if (provider === 'curseforge') {
      const items = await downloadEngine.searchCurseForgeAddons({
        query,
        minecraftVersion: pack.minecraftVersion || '1.21.1',
        proxyBaseUrl: UPDATER_FILE_CONFIG.curseForgeProxyUrl || process.env.YUYELIGHT_CURSEFORGE_PROXY_URL || '',
      });
      return { ok: true, provider: 'curseforge', items };
    }
    const items = await downloadEngine.searchModrinthAddons({
      query,
      minecraftVersion: pack.minecraftVersion || '1.21.1',
      loader: pack.loader || 'NeoForge',
    });
    return { ok: true, provider: 'modrinth', items };
  } catch (err) {
    return {
      ok: false,
      provider: (err && err.provider) || provider,
      statusCode: (err && err.statusCode) || null,
      probableCause: (err && err.probableCause) || null,
      error: err && err.message ? err.message : String(err),
    };
  }
});

ipcMain.handle('cancel-addon-download', () => {
  if (activeAddonAbort) {
    activeAddonAbort.abort();
    activeAddonAbort = null;
    return { ok: true, cancelled: true };
  }
  return { ok: true, cancelled: false };
});

ipcMain.handle('install-optional-addon', async (_event, addonOrId) => {
  if (isGameRunning()) {
    return { ok: false, error: 'Cierra Minecraft antes de instalar un addon.' };
  }
  const addon =
    typeof addonOrId === 'string'
      ? ADDONS_CATALOG.find((a) => a.id === addonOrId)
      : addonOrId && typeof addonOrId === 'object'
        ? addonOrId
        : null;
  if (!addon) {
    return { ok: false, error: 'Addon no encontrado en el catálogo.' };
  }
  if (activeAddonAbort) {
    try { activeAddonAbort.abort(); } catch {}
  }
  activeAddonAbort = new AbortController();
  try {
    const res = await addonsCore.installOptionalAddon({
      instanceDir: INSTANCE_DIR,
      addon,
      packConfig: getEffectivePackManifest(),
      downloadEngine,
      resolverOptions: {
        curseForgeProxyUrl:
          UPDATER_FILE_CONFIG.curseForgeProxyUrl || process.env.YUYELIGHT_CURSEFORGE_PROXY_URL || '',
      },
      signal: activeAddonAbort.signal,
      onProgress: ({ percent, resumed }) => {
        sendProgress(
          'Descargando addon: ' + addon.name,
          (resumed ? 'Reanudando descarga segura (' : 'Verificando descarga segura (') + percent + '%)',
          percent,
          'running'
        );
      },
    });
    sendProgress('Addon instalado', res.name + ' v' + res.version + ' verificado.', 100, 'idle');
    return res;
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    sendProgress('Error instalando addon', msg, 0, 'error');
    return {
      ok: false,
      provider: (err && err.provider) || addon.provider || null,
      fileName: (err && err.fileName) || addon.fileName || null,
      statusCode: (err && err.statusCode) || null,
      probableCause: (err && err.probableCause) || null,
      cancelled: Boolean(err && err.cancelled),
      error: msg,
    };
  } finally {
    activeAddonAbort = null;
  }
});

ipcMain.handle('uninstall-optional-addon', (_event, addonId) => {
  if (isGameRunning()) {
    return { ok: false, error: 'Cierra Minecraft antes de desinstalar un addon.' };
  }
  try {
    return addonsCore.uninstallOptionalAddon({
      instanceDir: INSTANCE_DIR,
      addonId,
      packConfig: getEffectivePackManifest(),
    });
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('get-update-status', () => {
  return getUpdater().getStatus();
});

ipcMain.handle('check-updates', async (_event, channel) => {
  return await getUpdater().checkForUpdates(channel);
});

ipcMain.handle('download-update', async () => {
  return await getUpdater().downloadUpdate();
});

ipcMain.handle('cancel-update-download', () => {
  return getUpdater().cancelDownload();
});

ipcMain.handle('install-update-now', () => {
  return getUpdater().installNow();
});

ipcMain.handle('save-updater-settings', (_event, settings) => {
  const saved = savePrefs({
    updateChannel: settings && settings.channel,
    autoUpdateEnabled: settings && settings.autoUpdateEnabled,
    githubOwner: settings && settings.githubOwner,
    githubRepo: settings && settings.githubRepo,
    modpackManifestUrl: settings && settings.modpackManifestUrl,
  });
  return getUpdater().setSettings({
    channel: saved.updateChannel,
    autoUpdateEnabled: saved.autoUpdateEnabled,
    githubOwner: saved.githubOwner,
    githubRepo: saved.githubRepo,
  });
});

ipcMain.handle('run-diagnostics', async () => {
  return await runSystemDiagnostics();
});

ipcMain.handle('open-instance-folder', async () => {
  ensureDir(MODS_DIR);
  await shell.openPath(INSTANCE_DIR);
  return true;
});

ipcMain.handle('launch-game', async (_event, overrides) => {
  if (isLaunching) {
    return { ok: false, error: 'Ya hay un lanzamiento en curso.' };
  }
  isLaunching = true;
  const prefs = savePrefs(overrides || {});

  try {
    sendProgress('Preparando instancia', 'Comprobando carpeta de ' + PACK_CONFIG.serverName + '...', 2);
    await syncAllModsAndConfigs();

    const javaBin = await ensureJava21();
    const baseJson = await ensureVanillaMinecraft(PACK_CONFIG.minecraftVersion);
    const customJson = await ensureNeoForgeInstalled(javaBin);

    // Priority 6: Always enforce official Microsoft authentication for the public server
    const authorization = await authenticateMicrosoft(false);
    const fullAddress = getFullServerAddress();

    sendProgress(
      'Lanzando Minecraft ' + PACK_CONFIG.minecraftVersion,
      'Arrancando ' + PACK_CONFIG.loader + ' ' + PACK_CONFIG.loaderVersion + ' como ' + authorization.name + ' hacia ' + fullAddress + '...',
      95
    );

    const launchArgs = buildLaunchArguments(baseJson, customJson, authorization, prefs, fullAddress);
    const quickPlayVerified =
      !prefs.autoConnectServer ||
      (launchArgs.includes('--quickPlayMultiplayer') && launchArgs.includes(fullAddress));

    const logPath = path.join(INSTANCE_DIR, 'yuyelight-last-launch.log');
    const logStream = fs.createWriteStream(logPath, { flags: 'w' });
    logStream.write('JAVA: ' + javaBin + '\n');
    logStream.write('CWD: ' + INSTANCE_DIR + '\n');
    logStream.write('MC: ' + PACK_CONFIG.minecraftVersion + ' | LOADER: ' + PACK_CONFIG.loaderId + '\n');
    logStream.write('AUTH_MODE: microsoft (safeStorage=' + isSafeStorageReady() + ') | PLAYER: ' + authorization.name + '\n');
    logStream.write('SERVER: ' + fullAddress + ' | QUICK_PLAY: ' + quickPlayVerified + '\n');
    logStream.write('ARGS_COUNT: ' + launchArgs.length + '\n\n');

    const child = spawn(javaBin, launchArgs, {
      cwd: INSTANCE_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
    });
    activeGameProcess = child;

    const recentErrors = [];
    let sawGameWindow = false;

    const handleOutput = (chunk) => {
      const text = chunk.toString('utf8');
      logStream.write(text);
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.includes('Exception') || line.includes('Error') || line.includes('FATAL') || line.includes('Caused by')) {
          recentErrors.push(line);
          if (recentErrors.length > 6) recentErrors.shift();
        }
        if (line.includes('InvalidCredentialsException') || line.includes('Invalid session') || line.includes('Sesión no válida')) {
          sendProgress(
            '[AUTH] Sesión rechazada por el servidor',
            'Sesión inválida para ' + authorization.name + '. Cierra sesión en Ajustes y vuelve a iniciar con Microsoft.',
            100,
            'error'
          );
        } else if (line.includes('UnsatisfiedLinkError') || line.includes('Failed to locate library')) {
          sendProgress(
            '[NATIVAS] Error cargando librerías nativas Windows x64',
            line.slice(0, 120),
            100,
            'error'
          );
        } else if (line.includes('UnknownHostException') || line.includes('Connection refused') || line.includes('getsockopt')) {
          sendProgress(
            '[CONEXIÓN] No se pudo conectar a ' + fullAddress,
            'Comprueba tu conexión o ejecuta el Diagnóstico en Ajustes.',
            100,
            'error'
          );
        } else if (line.includes('LWJGL') || line.includes('Setting user') || line.includes('Sound engine started') || line.includes('Created:') || line.includes('Connecting to')) {
          sawGameWindow = true;
          sendProgress('Juego en ejecución', line.slice(0, 95), 100, 'launched');
        } else if (line.includes('ModLauncher') || line.includes('Loading') || line.includes('Found mod file')) {
          sendProgress('Cargando mods de ' + PACK_CONFIG.serverName + '...', line.slice(0, 95), 98);
        }
      }
    };

    child.stdout.on('data', handleOutput);
    child.stderr.on('data', handleOutput);

    child.on('error', (err) => {
      isLaunching = false;
      activeGameProcess = null;
      logStream.end();
      sendProgress('[JAVA] Error al abrir Java 21', err.message, 0, 'error');
    });

    child.on('close', (code) => {
      isLaunching = false;
      activeGameProcess = null;
      logStream.end();
      if (code && code !== 0 && !sawGameWindow) {
        const hint = recentErrors[recentErrors.length - 1] || ('Java terminó con código ' + code + '. Revisa yuyelight-last-launch.log');
        sendProgress('[NEOFORGE] Error al lanzar Minecraft (código ' + code + ')', hint.slice(0, 140), 0, 'error');
      } else {
        sendProgress('Sesión finalizada', 'Listo para volver a jugar.', 0, 'idle');
      }
    });

    sendProgress('Minecraft iniciando...', 'Cargando ' + PACK_CONFIG.loaderId + ' y los ' + (PACK_CONFIG.mods || []).length + ' mods verificados...', 97, 'launched');
    return { ok: true };
  } catch (err) {
    isLaunching = false;
    const msg = classifyLaunchError(err);
    sendProgress('Error al iniciar', msg, 0, 'error');
    return { ok: false, error: msg };
  }
});
