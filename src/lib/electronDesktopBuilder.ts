import JSZip from 'jszip';
import type { AddonEntry, ServerConfig } from '../types/launcher';
import type { ColonyNewsPost } from '../data/colonyNews';
import { ADDON_DOMAIN_CATEGORIES, OPTIONAL_ADDONS_CATALOG } from '../data/optionalAddons';
import { categoryFolder, getAddonBlob } from './addonStore';
import { buildMinecraftServersDat } from './nbtServersDat';
import type { PackProgressCallback } from './packBuilder';
import {
  buildAddonsCoreCjs,
  buildElectronBuilderConfigCjs,
  buildModpackCoreCjs,
  buildUpdaterCoreCjs,
} from './desktopCoreTemplates';
import { buildDownloadEngineCjs } from './downloadEngineTemplate';
import {
  buildChangelogMd,
  buildPublishingDocsMd,
  buildReleaseWorkflowYml,
} from './releaseDocsTemplates';

const HERO_BANNER_URL = '/src/assets/images/hero_minecraft_world_1797178320425.jpg';
const ATTACHED_OPTIONS_URL = '/assets/aistudio/options_09026457.txt';

function sanitizeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'yuyelight-launcher'
  );
}

function getLoaderId(config: ServerConfig): string {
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

function getExplicitServerAddress(config: ServerConfig): string {
  const port = config.serverPort || (config.edition === 'bedrock' ? '19132' : '25565');
  return `${config.serverIp}:${port}`;
}

function getLauncherVersion(config: ServerConfig): string {
  return /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(config.launcherVersion || '')
    ? config.launcherVersion
    : '1.2.0';
}

function buildDesktopPackageJson(config: ServerConfig): string {
  const fullAddress = getExplicitServerAddress(config);
  const launcherVersion = getLauncherVersion(config);
  const pkg = {
    name: `yuyelight-${sanitizeSlug(config.serverName)}`,
    productName: 'Yuyelight Launcher',
    version: launcherVersion,
    description: `Lanzador oficial de ${config.serverName} (${fullAddress}) · Minecraft ${config.minecraftVersion} · ${config.loader} ${config.loaderVersion}`,
    main: 'electron/main.cjs',
    scripts: {
      start: 'electron .',
      'build:exe': 'electron-builder --config electron-builder.config.cjs --win nsis portable --publish never',
      'build:nsis': 'electron-builder --config electron-builder.config.cjs --win nsis --publish never',
      'build:portable': 'electron-builder --config electron-builder.config.cjs --win portable --publish never',
      'publish:stable': 'electron-builder --config electron-builder.config.cjs --win nsis portable --publish always',
      'publish:beta': 'electron-builder --config electron-builder.config.cjs --win nsis portable --publish always',
    },
    dependencies: {
      msmc: '^5.0.5',
      'electron-updater': '^6.8.11',
    },
    devDependencies: {
      electron: '^33.2.0',
      'electron-builder': '^25.1.8',
    },
  };
  return JSON.stringify(pkg, null, 2);
}

function buildPreloadCjs(): string {
  return `const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yuyelight', {
  getState: () => ipcRenderer.invoke('get-state'),
  savePrefs: (prefs) => ipcRenderer.invoke('save-prefs', prefs),
  loginMicrosoft: () => ipcRenderer.invoke('login-microsoft'),
  logoutMicrosoft: () => ipcRenderer.invoke('logout-microsoft'),
  launchGame: (options) => ipcRenderer.invoke('launch-game', options),
  verifyModpack: () => ipcRenderer.invoke('verify-modpack'),
  repairModpack: () => ipcRenderer.invoke('repair-modpack'),
  checkModpackUpdate: (manifestUrl) => ipcRenderer.invoke('check-modpack-update', manifestUrl),
  applyModpackUpdate: (manifestUrl) => ipcRenderer.invoke('apply-modpack-update', manifestUrl),
  listModpackBackups: () => ipcRenderer.invoke('list-modpack-backups'),
  restoreModpackBackup: (backupId) => ipcRenderer.invoke('restore-modpack-backup', backupId),
  getAddonsCatalog: () => ipcRenderer.invoke('get-addons-catalog'),
  searchAddons: (payload) => ipcRenderer.invoke('search-addons', payload),
  installOptionalAddon: (addonOrId) => ipcRenderer.invoke('install-optional-addon', addonOrId),
  cancelAddonDownload: () => ipcRenderer.invoke('cancel-addon-download'),
  uninstallOptionalAddon: (addonId) => ipcRenderer.invoke('uninstall-optional-addon', addonId),
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  checkUpdates: (channel) => ipcRenderer.invoke('check-updates', channel),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  cancelUpdateDownload: () => ipcRenderer.invoke('cancel-update-download'),
  installUpdateNow: () => ipcRenderer.invoke('install-update-now'),
  saveUpdaterSettings: (settings) => ipcRenderer.invoke('save-updater-settings', settings),
  runDiagnostics: () => ipcRenderer.invoke('run-diagnostics'),
  openInstanceFolder: () => ipcRenderer.invoke('open-instance-folder'),
  windowAction: (action) => ipcRenderer.send('window-action', action),
  onProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('launch-progress', listener);
    return () => ipcRenderer.removeListener('launch-progress', listener);
  },
  onUpdateStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('update-status', listener);
    return () => ipcRenderer.removeListener('update-status', listener);
  },
});
`;
}

function buildMainCjs(): string {
  return `const { app, BrowserWindow, ipcMain, shell, safeStorage } = require('electron');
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
  return lower.endsWith('.so') || /\\.so\\.[0-9.]+$/.test(lower);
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

    const normalizedName = rawName.replace(/\\\\/g, '/');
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
  const group = parts[0].replace(/\\./g, '/');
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
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\\\Program Files';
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
      const classifierKey = String(lib.natives[osKey]).replace(/\\$\\{arch\\}/g, archBits);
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
  return str.replace(/\\$\\{([^}]+)\\}/g, (match, key) => {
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
    const firstLine = (verOut.split(/\\r?\\n/).find((l) => l.trim()) || '').trim();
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
  if (/^\\[(JAVA|AUTH|NEOFORGE|MODPACK|NATIVAS|INTEGRIDAD|CONEXIÓN)\\]/.test(raw)) {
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
    logStream.write('JAVA: ' + javaBin + '\\n');
    logStream.write('CWD: ' + INSTANCE_DIR + '\\n');
    logStream.write('MC: ' + PACK_CONFIG.minecraftVersion + ' | LOADER: ' + PACK_CONFIG.loaderId + '\\n');
    logStream.write('AUTH_MODE: microsoft (safeStorage=' + isSafeStorageReady() + ') | PLAYER: ' + authorization.name + '\\n');
    logStream.write('SERVER: ' + fullAddress + ' | QUICK_PLAY: ' + quickPlayVerified + '\\n');
    logStream.write('ARGS_COUNT: ' + launchArgs.length + '\\n\\n');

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
      for (const rawLine of text.split(/\\r?\\n/)) {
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
`;
}

function buildDesktopIndexHtml(config: ServerConfig, news: ColonyNewsPost[]): string {
  const safeNewsJson = JSON.stringify(news).replace(/</g, '\\u003c');
  const safeCategoriesJson = JSON.stringify(ADDON_DOMAIN_CATEGORIES).replace(/</g, '\\u003c');
  const fullAddress = getExplicitServerAddress(config);
  const launcherVer = getLauncherVersion(config);
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Yuyelight Launcher — ${config.serverName}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Playfair+Display:ital,wght@0,600;0,700;1,500;1,600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #0f0c16;
      --titlebar: #0c0913;
      --rail: #130e1c;
      --dock: #140f1e;
      --card: #161121;
      --card-hi: #231b33;
      --ghost-bg: #1f182e;
      --ghost-hi: #2b2140;
      --gold: #e5c57f;
      --gold-border: rgba(229, 197, 127, 0.32);
      --gold-glow: rgba(229, 197, 127, 0.5);
      --btn-grad: linear-gradient(135deg, #f3dfad 0%, #dfc078 52%, #c99f51 100%);
      --btn-ink: #171122;
      --kicker: #c8b899;
      --ivory: #faf6ee;
      --muted: #9d90b2;
      --border: rgba(255, 255, 255, 0.08);
    }
    :root[data-theme="emerald"] {
      --bg: #08120e;
      --titlebar: #060e0b;
      --rail: #0b1813;
      --dock: #0d1c16;
      --card: #10211a;
      --card-hi: #183228;
      --ghost-bg: #142a21;
      --ghost-hi: #1d3c2f;
      --gold: #5eead4;
      --gold-border: rgba(94, 234, 212, 0.34);
      --gold-glow: rgba(52, 211, 153, 0.45);
      --btn-grad: linear-gradient(135deg, #99f6e4 0%, #34d399 52%, #059669 100%);
      --btn-ink: #052016;
      --kicker: #86efac;
      --ivory: #f0fdf8;
      --muted: #8cb5a6;
      --border: rgba(167, 243, 208, 0.11);
    }
    :root[data-theme="nether"] {
      --bg: #160a0a;
      --titlebar: #110707;
      --rail: #1c0d0d;
      --dock: #1e0f0e;
      --card: #241211;
      --card-hi: #361b18;
      --ghost-bg: #2e1614;
      --ghost-hi: #42201d;
      --gold: #fb923c;
      --gold-border: rgba(251, 146, 60, 0.36);
      --gold-glow: rgba(249, 115, 22, 0.5);
      --btn-grad: linear-gradient(135deg, #fed7aa 0%, #fb923c 52%, #ea580c 100%);
      --btn-ink: #220a04;
      --kicker: #fdba74;
      --ivory: #fff7ed;
      --muted: #c29b91;
      --border: rgba(254, 215, 170, 0.11);
    }
    :root[data-theme="glacial"] {
      --bg: #080f18;
      --titlebar: #060b12;
      --rail: #0b1420;
      --dock: #0d1826;
      --card: #101d2e;
      --card-hi: #192d46;
      --ghost-bg: #15253a;
      --ghost-hi: #1f3654;
      --gold: #7dd3fc;
      --gold-border: rgba(125, 211, 252, 0.36);
      --gold-glow: rgba(56, 189, 248, 0.45);
      --btn-grad: linear-gradient(135deg, #bae6fd 0%, #38bdf8 52%, #0284c7 100%);
      --btn-ink: #071929;
      --kicker: #93c5fd;
      --ivory: #f0f9ff;
      --muted: #8fa9c4;
      --border: rgba(186, 230, 253, 0.11);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--ivory);
      font-family: "Plus Jakarta Sans", system-ui, sans-serif;
      overflow: hidden;
      height: 100vh;
      display: flex;
      flex-direction: column;
      user-select: none;
      transition: background-color 0.2s ease, color 0.2s ease;
    }
    .titlebar {
      height: 34px;
      background: var(--titlebar);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 8px 0 14px;
      -webkit-app-region: drag;
      flex-shrink: 0;
    }
    .titlebar-brand { font-size: 12px; color: var(--kicker); font-weight: 600; letter-spacing: 0.06em; }
    .win-controls { display: flex; gap: 4px; -webkit-app-region: no-drag; }
    .win-btn {
      width: 30px; height: 24px; border: 0; background: transparent;
      color: var(--muted); border-radius: 6px; cursor: pointer; font-size: 13px;
    }
    .win-btn:hover { background: rgba(255,255,255,0.08); color: #fff; }
    .win-btn.close:hover { background: #dc2626; color: #fff; }

    .workspace { display: flex; flex: 1; min-height: 0; }
    .rail {
      width: 82px; background: var(--rail); border-right: 1px solid var(--border);
      display: flex; flex-direction: column; align-items: center; justify-content: space-between;
      padding: 18px 8px; flex-shrink: 0;
    }
    .monogram { font-family: "Playfair Display", Georgia, serif; font-size: 30px; font-weight: 700; color: var(--gold); cursor: pointer; }
    .nav-group { display: flex; flex-direction: column; gap: 6px; width: 100%; margin-top: 20px; }
    .nav-btn {
      width: 100%; border: 0; background: transparent; color: var(--muted);
      padding: 10px 4px; border-radius: 12px; cursor: pointer;
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      font-size: 10px; font-weight: 600;
    }
    .nav-btn:hover { color: var(--ivory); background: rgba(255,255,255,0.04); }
    .nav-btn.active { background: var(--card-hi); color: var(--gold); }
    .main { flex: 1; overflow-y: auto; padding: 26px 36px 32px; }
    .container { max-width: 1140px; margin: 0 auto; }

    .serif { font-family: "Playfair Display", Georgia, serif; }
    .mono { font-family: "JetBrains Mono", monospace; font-variant-numeric: tabular-nums; }
    .kicker { font-size: 11px; letter-spacing: 0.16em; color: var(--kicker); text-transform: uppercase; margin-bottom: 6px; }
    .hero-head { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 20px; gap: 16px; }
    .hero-head h1 { font-size: 38px; line-height: 1.06; }
    .hero-head h1 em { display: block; color: var(--gold); font-style: italic; font-weight: 500; }

    .update-banner {
      display: none;
      margin-bottom: 18px;
      padding: 16px 20px;
      border-radius: 14px;
      background: var(--card-hi);
      border: 1px solid var(--gold-border);
    }
    .update-banner.visible { display: block; }

    .showcase {
      border-radius: 18px; border: 1px solid var(--gold-border);
      background: var(--card); overflow: hidden; margin-bottom: 18px;
    }
    .banner {
      position: relative; min-height: 290px; padding: 34px 40px;
      background-image: linear-gradient(90deg, rgba(19,14,29,0.92) 0%, rgba(23,17,38,0.68) 55%, rgba(23,17,38,0.22) 100%), url('../assets/banner.jpg');
      background-size: cover; background-position: center;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .banner h2 { font-size: 50px; line-height: 0.98; margin: 10px 0 14px; }
    .banner h2 em { display: block; color: var(--gold); font-style: italic; font-weight: 500; }
    .banner p { color: #ded6e8; font-size: 14px; line-height: 1.6; max-width: 420px; }
    .banner-meta { margin-top: 16px; font-size: 12px; color: var(--gold); }

    .dock {
      border-top: 1px solid var(--border); background: var(--dock);
      padding: 18px 28px; display: flex; align-items: center; justify-content: space-between; gap: 20px;
    }
    .play-btn {
      border: 0; border-radius: 12px; padding: 14px 52px; cursor: pointer;
      background: var(--btn-grad);
      color: var(--btn-ink); font-weight: 800; font-size: 14px; letter-spacing: 0.14em;
      box-shadow: 0 10px 26px -10px var(--gold-glow);
    }
    .play-btn:hover { filter: brightness(1.06); }
    .play-btn:disabled { opacity: 0.55; cursor: wait; }

    .progress-box {
      padding: 12px 28px 16px; background: var(--bg); border-top: 1px solid var(--gold-border);
      display: none;
    }
    .progress-box.visible { display: block; }
    .progress-row { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 8px; }
    .bar-bg { height: 6px; border-radius: 99px; background: rgba(255,255,255,0.08); overflow: hidden; }
    .bar-fill { height: 100%; width: 0%; background: var(--gold); transition: width 0.2s ease; }

    .grid-2 { display: grid; grid-template-columns: 5fr 7fr; gap: 18px; }
    .grid-addons { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .panel { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 22px; }
    .ip-box { display: flex; justify-content: space-between; align-items: center; margin: 14px 0 18px; }
    .btn-ghost {
      border: 1px solid var(--gold-border); background: var(--ghost-bg); color: var(--gold);
      border-radius: 10px; padding: 8px 14px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .btn-ghost:hover { background: var(--ghost-hi); }
    .btn-ghost:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-gold {
      border: 0; border-radius: 10px; padding: 8px 16px; font-size: 12px; font-weight: 700;
      cursor: pointer; background: var(--btn-grad); color: var(--btn-ink);
    }
    .btn-gold:disabled { opacity: 0.5; cursor: not-allowed; }

    .text-input {
      width: 100%; background: var(--bg); border: 1px solid var(--border); color: var(--ivory);
      border-radius: 10px; padding: 9px 12px; font-size: 12px; font-family: inherit;
    }
    .text-input:focus { outline: none; border-color: var(--gold-border); }

    .cat-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
    .cat-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--muted);
      border-radius: 8px; padding: 6px 11px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .cat-btn.active { border-color: var(--gold-border); background: var(--card-hi); color: var(--gold); }

    .theme-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .theme-card {
      border: 1px solid var(--border); background: var(--bg); color: var(--ivory);
      border-radius: 12px; padding: 12px; cursor: pointer; text-align: left;
      display: flex; align-items: center; gap: 11px; transition: border-color 0.15s ease, background 0.15s ease;
    }
    .theme-card:hover { border-color: var(--gold-border); background: var(--card-hi); }
    .theme-card.active { border-color: var(--gold); background: var(--card-hi); }
    .theme-swatch {
      width: 30px; height: 30px; border-radius: 9px; flex-shrink: 0;
      border: 1px solid rgba(255,255,255,0.18);
    }

    .addon-card {
      background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px;
      display: flex; flex-direction: column; justify-content: space-between; gap: 12px;
    }
    .addon-head { display: flex; gap: 12px; align-items: flex-start; }
    .addon-thumb {
      width: 48px; height: 48px; border-radius: 10px; border: 1px solid var(--gold-border);
      object-fit: cover; flex-shrink: 0; background: var(--bg);
    }

    .list-row {
      display: flex; justify-content: space-between; align-items: center; gap: 14px;
      padding: 12px 0; border-bottom: 1px solid rgba(255,255,255,0.06); font-size: 13px;
    }
    .list-row:last-child { border-bottom: 0; }
    .view { display: none; }
    .view.active { display: block; }
    .field { margin-bottom: 14px; }
    .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    .auth-box {
      background: var(--bg); border: 1px solid var(--gold-border);
      border-radius: 12px; padding: 14px;
    }
    .diag-item {
      display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
      padding: 10px 0; border-bottom: 1px solid rgba(255,255,255,0.06); font-size: 12px;
    }
    .diag-item:last-child { border-bottom: 0; }
  </style>
</head>
<body>
  <div class="titlebar">
    <span class="titlebar-brand">Yuyelight Launcher</span>
    <div class="win-controls">
      <button class="win-btn" onclick="window.yuyelight.windowAction('minimize')">—</button>
      <button class="win-btn" onclick="window.yuyelight.windowAction('maximize')">□</button>
      <button class="win-btn close" onclick="window.yuyelight.windowAction('close')">×</button>
    </div>
  </div>

  <div class="workspace">
    <aside class="rail">
      <div style="width:100%; text-align:center;">
        <div class="monogram" onclick="switchTab('inicio')">Y✦</div>
        <div class="nav-group">
          <button id="nav-inicio" class="nav-btn active" onclick="switchTab('inicio')"><span>⌂</span><span>Inicio</span></button>
          <button id="nav-modpack" class="nav-btn" onclick="switchTab('modpack')"><span>▤</span><span>Modpack</span></button>
          <button id="nav-addons" class="nav-btn" onclick="switchTab('addons')"><span>✦</span><span>Addons</span></button>
          <button id="nav-novedades" class="nav-btn" onclick="switchTab('novedades')"><span>☰</span><span>Novedades</span></button>
        </div>
      </div>
      <div style="width:100%; text-align:center;">
        <button id="nav-ajustes" class="nav-btn" onclick="switchTab('ajustes')"><span>⚙</span><span>Ajustes</span></button>
        <div id="rail-ver" class="mono" style="font-size:10px; color:#675c7a; margin-top:8px;">${launcherVer}</div>
      </div>
    </aside>

    <main class="main">
      <div class="container">
        <div id="update-banner" class="update-banner">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px;">
            <div>
              <div class="kicker" style="color:var(--gold); margin-bottom:4px;">Actualización de Yuyelight disponible</div>
              <div id="upd-banner-title" class="serif" style="font-size:20px;">Nueva versión disponible</div>
              <div id="upd-banner-notes" style="font-size:12px; color:#c8bdd9; margin-top:6px; white-space:pre-line;"></div>
            </div>
            <div style="display:flex; gap:8px; flex-shrink:0;">
              <button id="upd-download-btn" class="btn-gold" onclick="handleDownloadUpdate()">Descargar</button>
              <button id="upd-cancel-btn" class="btn-ghost" style="display:none;" onclick="handleCancelUpdate()">Cancelar</button>
              <button id="upd-install-btn" class="btn-gold" style="display:none;" onclick="handleInstallUpdate()">Reiniciar e instalar</button>
              <button id="upd-postpone-btn" class="btn-ghost" onclick="postponeUpdateBanner()">Posponer</button>
            </div>
          </div>
          <div id="upd-banner-bar-wrap" style="display:none; margin-top:12px;">
            <div class="progress-row"><span id="upd-banner-msg">Descargando...</span><span id="upd-banner-pct" class="mono" style="color:var(--gold);">0%</span></div>
            <div class="bar-bg"><div id="upd-banner-fill" class="bar-fill"></div></div>
          </div>
        </div>

        <!-- INICIO -->
        <section id="view-inicio" class="view active">

          <div class="hero-head">
            <div>
              <div class="kicker">Tu próxima historia empieza aquí</div>
              <h1 class="serif">Un hogar.<em>Un nuevo mundo.</em></h1>
            </div>
            <div class="mono" style="font-size:12px; color:#9d90b2;">Temporada <strong style="color:#e5c57f;">01</strong> · 2026</div>
          </div>

          <div class="showcase">
            <div class="banner">
              <div>
                <div class="kicker" style="color:#e5c57f;">✦ Modpack de la comunidad</div>
                <h2 id="hero-title" class="serif">Yuyelight</h2>
                <p>Levanta tu hogar. Da forma a tu colonia.<br />Escribe la historia junto a los tuyos.</p>
                <div id="hero-meta" class="banner-meta mono">Minecraft ${config.minecraftVersion} | ${config.loader} ${config.loaderVersion}</div>
              </div>
              <div style="text-align:right; font-size:11px; letter-spacing:0.15em; color:#d7cbe8;">
                <span class="mono" style="color:#e5c57f; font-weight:700;">01</span> — Valle de Yuyelight
              </div>
            </div>

            <div class="dock">
              <div>
                <div style="font-size:11px; color:#9d90b2;">Instancia preparada</div>
                <div id="dock-instance" class="serif" style="font-size:18px; font-weight:600;">${config.serverName}-${config.packVersion}</div>
                <div id="dock-account" class="mono" style="font-size:11px; color:#e5c57f; margin-top:2px;">Cuenta Microsoft (Oficial)</div>
              </div>
              <button id="play-btn" class="play-btn" onclick="handleLaunch()">JUGAR ▶</button>
              <div id="dock-specs" class="mono" style="font-size:12px; color:#b8aec8;">Java 21 | 26 mods</div>
            </div>

            <div id="progress-box" class="progress-box">
              <div class="progress-row">
                <span id="prog-stage">Preparando...</span>
                <span id="prog-pct" class="mono" style="color:#e5c57f;">0%</span>
              </div>
              <div class="bar-bg"><div id="prog-fill" class="bar-fill"></div></div>
              <div id="prog-detail" class="mono" style="font-size:11px; color:#9d90b2; margin-top:6px;"></div>
            </div>
          </div>

          <div class="grid-2">
            <div class="panel">
              <div class="kicker">Conecta con la colonia</div>
              <div class="ip-box">
                <div>
                  <div style="font-size:11px; color:#8a7f9b;">Dirección del servidor</div>
                  <div id="server-ip-text" class="mono" style="font-size:15px; font-weight:600; margin-top:4px;">${fullAddress}</div>
                </div>
                <button id="copy-ip-btn" class="btn-ghost" onclick="copyIp()">Copiar</button>
              </div>
              <div style="border-top:1px solid var(--border); padding-top:12px; display:flex; justify-content:space-between; font-size:11px; color:#9d90b2;">
                <span id="launcher-modpack-versions" class="mono">Launcher v${launcherVer} · Modpack v${config.packVersion}</span>
                <button class="btn-ghost" style="padding:4px 10px; font-size:11px;" onclick="window.yuyelight.openInstanceFolder()">Abrir carpeta mods</button>
              </div>
            </div>

            <div class="panel">
              <div class="kicker">Diario de la colonia</div>
              <h3 class="serif" style="font-size:20px; margin-bottom:10px;">Noticias del reino</h3>
              <div id="home-news-list"></div>
            </div>
          </div>
        </section>

        <!-- MODPACK -->
        <section id="view-modpack" class="view">
          <div class="hero-head">
            <div>
              <div class="kicker">Actualizador independiente · Verificación SHA-1</div>
              <h1 class="serif">Modpack de <em>la colonia</em></h1>
              <div id="mods-summary" class="mono" style="font-size:12px; color:#e5c57f; margin-top:6px;">26 mods oficiales</div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button id="mp-check-btn" class="btn-ghost" onclick="handleCheckModpackUpdate()">Comprobar actualización</button>
              <button id="mp-repair-btn" class="btn-ghost" onclick="handleRepairModpack()">Verificar / Reparar 26 mods</button>
              <button class="btn-ghost" onclick="window.yuyelight.openInstanceFolder()">Abrir carpeta</button>
            </div>
          </div>

          <div id="mp-update-panel" class="panel" style="display:none; margin-bottom:16px; border-color:rgba(229,197,127,0.34);"></div>

          <div class="panel" id="mods-list" style="margin-bottom:16px;"></div>

          <div class="panel">
            <div class="kicker">Seguridad de la instancia</div>
            <h3 class="serif" style="font-size:20px; margin-bottom:8px;">Copias de seguridad del modpack</h3>
            <div style="font-size:12px; color:#9d90b2; margin-bottom:10px;">Antes de cada actualización del modpack se crea una copia automática conservando tus mundos, capturas y ajustes.</div>
            <div id="mp-backups-list" style="font-size:12px; color:#8a7f9b;">Todavía no hay copias de seguridad anteriores.</div>
          </div>
        </section>

        <!-- ADDONS -->
        <section id="view-addons" class="view">
          <div class="hero-head">
            <div>
              <div class="kicker">Catálogo compatible con Minecraft ${config.minecraftVersion} · ${config.loader}</div>
              <h1 class="serif">Addons de <em>la comunidad</em></h1>
              <div style="font-size:12px; color:#9d90b2; margin-top:6px;">Extensiones opcionales verificadas. Bloquea automáticamente archivos Bedrock o cargadores incompatibles.</div>
            </div>
            <div style="width:260px;">
              <input id="addons-search" class="text-input" placeholder="Buscar addon por nombre o autor..." oninput="renderAddons()" />
            </div>
          </div>
          <div id="addons-cats" class="cat-bar"></div>
          <div id="addons-feedback" class="mono" style="font-size:11px; color:#e5c57f; margin-bottom:12px; display:none;"></div>
          <div id="addons-grid" class="grid-addons"></div>
        </section>

        <!-- NOVEDADES -->
        <section id="view-novedades" class="view">
          <div class="hero-head">
            <div>
              <div class="kicker">Diario de la colonia</div>
              <h1 class="serif">Noticias del <em>reino</em></h1>
            </div>
          </div>
          <div class="panel" id="full-news-list"></div>
        </section>

        <!-- AJUSTES -->
        <section id="view-ajustes" class="view">
          <div class="hero-head">
            <div>
              <div class="kicker">Cuenta oficial, auto-updater, rendimiento y diagnóstico</div>
              <h1 class="serif">Ajustes del <em>lanzador</em></h1>
            </div>
          </div>
          <div class="grid-2" style="align-items:start;">
            <div style="display:flex; flex-direction:column; gap:16px;">
              <div class="panel">
                <div class="field">
                  <label>Autenticación oficial de Minecraft Java (modo offline desactivado)</label>
                  <div class="auth-box">
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
                      <div>
                        <div style="font-size:13px; font-weight:600; color:#faf6ee;">Cuenta Microsoft</div>
                        <div id="ms-account-status" class="mono" style="font-size:11px; color:#e5c57f; margin-top:3px;">No iniciada (se abrirá al pulsar Jugar)</div>
                      </div>
                      <div style="display:flex; gap:8px;">
                        <button class="btn-ghost" onclick="handleMsLogin()">Iniciar / Cambiar</button>
                        <button id="ms-logout-btn" class="btn-ghost" style="display:none;" onclick="handleMsLogout()">Cerrar</button>
                      </div>
                    </div>
                    <div id="ms-storage-note" class="mono" style="font-size:10px; color:#8a7f9b; margin-top:8px;">
                      Protección de credenciales: Electron safeStorage
                    </div>
                  </div>
                </div>
                <div class="field">
                  <label>Memoria RAM asignada: <strong id="ram-label" class="mono" style="color:#e5c57f;">4 GB</strong></label>
                  <input id="ram-range" type="range" min="2" max="16" step="1" value="4" style="width:100%; accent-color:#e5c57f;" oninput="document.getElementById('ram-label').textContent=this.value+' GB'" onchange="persistPrefs()" />
                </div>
                <div class="field" style="margin-bottom:0;">
                  <label style="display:flex; align-items:center; gap:8px; cursor:pointer; color:#faf6ee;">
                    <input id="autoconnect-chk" type="checkbox" checked style="accent-color:#e5c57f;" onchange="persistPrefs()" />
                    <span>Entrar automáticamente a <span class="mono" style="color:#e5c57f;">${fullAddress}</span> (--quickPlayMultiplayer)</span>
                  </label>
                </div>
              </div>

              <div class="panel">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
                  <div>
                    <div class="kicker" style="margin-bottom:2px;">Auto-Updater · electron-updater</div>
                    <h3 class="serif" style="font-size:20px;">Actualizaciones de Yuyelight</h3>
                  </div>
                  <button id="upd-check-btn" class="btn-ghost" onclick="handleCheckUpdates()">Buscar actualizaciones</button>
                </div>
                <div id="upd-settings-summary" class="mono" style="font-size:11px; color:var(--gold); margin-bottom:10px;">Yuyelight v${launcherVer}</div>
                <div id="upd-settings-msg" style="font-size:12px; color:#c8bdd9; margin-bottom:10px;">Listo para comprobar actualizaciones.</div>
                <div id="upd-settings-actions" style="display:none; gap:8px; margin-bottom:12px;">
                  <button id="upd-settings-download-btn" class="btn-gold" style="display:none;" onclick="handleDownloadUpdate()">Descargar actualización</button>
                  <button id="upd-settings-cancel-btn" class="btn-ghost" style="display:none;" onclick="handleCancelUpdate()">Cancelar descarga</button>
                  <button id="upd-settings-install-btn" class="btn-gold" style="display:none;" onclick="handleInstallUpdate()">Reiniciar e instalar</button>
                </div>
                <div class="field">
                  <label>Canal de actualizaciones</label>
                  <div style="display:flex; gap:8px;">
                    <button id="ch-stable-btn" class="cat-btn active" onclick="setUpdateChannel('stable')">Estable (latest.yml)</button>
                    <button id="ch-beta-btn" class="cat-btn" onclick="setUpdateChannel('beta')">Beta opcional (beta.yml)</button>
                  </div>
                </div>
                <div class="field">
                  <label style="display:flex; align-items:center; gap:8px; cursor:pointer; color:#faf6ee;">
                    <input id="autoupdate-chk" type="checkbox" checked style="accent-color:#e5c57f;" onchange="persistUpdaterSettings()" />
                    <span>Comprobar actualizaciones automáticamente al iniciar</span>
                  </label>
                </div>
                <div class="field" style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                  <div>
                    <label>GitHub Owner (YUYELIGHT_GH_OWNER)</label>
                    <input id="gh-owner-input" class="text-input mono" placeholder="Sin configurar" onchange="persistUpdaterSettings()" />
                  </div>
                  <div>
                    <label>GitHub Repo (YUYELIGHT_GH_REPO)</label>
                    <input id="gh-repo-input" class="text-input mono" placeholder="Sin configurar" onchange="persistUpdaterSettings()" />
                  </div>
                </div>
                <div class="field">
                  <label>Manifiesto remoto del modpack (HTTPS opcional — vacío usa config/pack.json local)</label>
                  <input id="mp-url-input" class="text-input mono" placeholder="Vacío intencionadamente (manifiesto local config/pack.json)" onchange="persistUpdaterSettings()" />
                </div>
                <div id="upd-last-check" class="mono" style="font-size:10px; color:#8a7f9b; margin-bottom:10px;">Última comprobación: pendiente</div>
                <div style="border-top:1px solid var(--border); padding-top:10px;">
                  <div style="font-size:11px; color:#c8b899; margin-bottom:6px;">Historial de actualizaciones</div>
                  <div id="upd-history-list" style="font-size:11px; color:#8a7f9b;">Sin actualizaciones registradas todavía.</div>
                </div>
              </div>
            </div>

            <div style="display:flex; flex-direction:column; gap:16px;">
              <div class="panel">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px;">
                  <div>
                    <div class="kicker" style="margin-bottom:2px;">Apariencia · v${launcherVer}</div>
                    <h3 class="serif" style="font-size:20px;">Tema visual del lanzador</h3>
                  </div>
                  <span id="theme-active-label" class="mono" style="font-size:11px; color:var(--gold);">Yuyelight</span>
                </div>
                <div class="theme-grid">
                  <button type="button" id="theme-btn-yuyelight" class="theme-card active" onclick="selectTheme('yuyelight')">
                    <span class="theme-swatch" style="background:linear-gradient(135deg,#161121 45%,#e5c57f 100%);"></span>
                    <div>
                      <div style="font-size:13px; font-weight:600;">Yuyelight</div>
                      <div style="font-size:11px; color:var(--muted);">Crepúsculo violeta y oro</div>
                    </div>
                  </button>
                  <button type="button" id="theme-btn-emerald" class="theme-card" onclick="selectTheme('emerald')">
                    <span class="theme-swatch" style="background:linear-gradient(135deg,#10211a 45%,#5eead4 100%);"></span>
                    <div>
                      <div style="font-size:13px; font-weight:600;">Bosque Esmeralda</div>
                      <div style="font-size:11px; color:var(--muted);">Musgo nocturno y jade</div>
                    </div>
                  </button>
                  <button type="button" id="theme-btn-nether" class="theme-card" onclick="selectTheme('nether')">
                    <span class="theme-swatch" style="background:linear-gradient(135deg,#241211 45%,#fb923c 100%);"></span>
                    <div>
                      <div style="font-size:13px; font-weight:600;">Forja Nether</div>
                      <div style="font-size:11px; color:var(--muted);">Obsidiana y brasas ámbar</div>
                    </div>
                  </button>
                  <button type="button" id="theme-btn-glacial" class="theme-card" onclick="selectTheme('glacial')">
                    <span class="theme-swatch" style="background:linear-gradient(135deg,#101d2e 45%,#7dd3fc 100%);"></span>
                    <div>
                      <div style="font-size:13px; font-weight:600;">Hielo Glacial</div>
                      <div style="font-size:11px; color:var(--muted);">Noche ártica y cristal</div>
                    </div>
                  </button>
                </div>
              </div>

              <div class="panel">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px;">
                  <div>
                    <div class="kicker" style="margin-bottom:2px;">Comprobación técnica</div>
                    <h3 class="serif" style="font-size:20px;">Diagnóstico del sistema</h3>
                  </div>
                  <button id="diag-btn" class="btn-ghost" onclick="runDiag()">Ejecutar diagnóstico</button>
                </div>
                <div id="diag-results" style="font-size:12px; color:var(--muted);">
                  Pulsa «Ejecutar diagnóstico» para comprobar Java 21, autenticación Microsoft, NeoForge ${config.loaderVersion}, integridad SHA-1 de los 26 mods y conexión TCP a ${fullAddress}.
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>

  <script>
    const NEWS = ${safeNewsJson};
    const ADDON_CATEGORIES = ${safeCategoriesJson};
    let appState = null;
    let activeAddonCategory = 'Todas';
    let updateBannerPostponed = false;

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function formatBytes(bytes) {
      const b = Number(bytes || 0);
      if (b < 1024) return b + ' B';
      if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
      return (b / (1024 * 1024)).toFixed(2) + ' MB';
    }

    const THEME_LABELS = {
      yuyelight: 'Yuyelight',
      emerald: 'Bosque Esmeralda',
      nether: 'Forja Nether',
      glacial: 'Hielo Glacial',
    };

    function applyThemeVisual(themeId) {
      const id = THEME_LABELS[themeId] ? themeId : 'yuyelight';
      if (id === 'yuyelight') {
        document.documentElement.removeAttribute('data-theme');
      } else {
        document.documentElement.setAttribute('data-theme', id);
      }
      try { localStorage.setItem('yuyelight_theme', id); } catch {}
      Object.keys(THEME_LABELS).forEach((key) => {
        const el = document.getElementById('theme-btn-' + key);
        if (el) el.classList.toggle('active', key === id);
      });
      const lbl = document.getElementById('theme-active-label');
      if (lbl) lbl.textContent = THEME_LABELS[id];
    }

    async function selectTheme(themeId) {
      applyThemeVisual(themeId);
      if (window.yuyelight && window.yuyelight.savePrefs) {
        await window.yuyelight.savePrefs({ theme: themeId });
      }
    }

    try {
      const cachedTheme = localStorage.getItem('yuyelight_theme');
      if (cachedTheme) applyThemeVisual(cachedTheme);
    } catch {}

    function switchTab(tab) {
      ['inicio','modpack','addons','novedades','ajustes'].forEach((t) => {
        document.getElementById('view-' + t).classList.toggle('active', t === tab);
        document.getElementById('nav-' + t).classList.toggle('active', t === tab);
      });
    }

    async function loadState() {
      appState = await window.yuyelight.getState();
      const c = appState.config;
      const p = appState.prefs;
      const acc = appState.msAccount;
      if (p && p.theme) applyThemeVisual(p.theme);
      const addr = c.serverIp + ':' + (c.serverPort || '25565');
      document.getElementById('rail-ver').textContent = c.launcherVersion || '1.2.2';
      document.getElementById('hero-meta').textContent = 'Minecraft ' + c.minecraftVersion + ' | ' + c.loader + ' ' + c.loaderVersion;
      document.getElementById('dock-instance').textContent = c.serverName + '-' + c.packVersion;
      document.getElementById('dock-specs').textContent = 'Java 21 | ' + appState.mods.length + ' mods | ' + p.ramGb + ' GB';
      document.getElementById('launcher-modpack-versions').textContent = 'Launcher v' + (c.launcherVersion || '1.2.2') + ' · Modpack v' + c.packVersion;
      document.getElementById('server-ip-text').textContent = addr;
      document.getElementById('ram-range').value = p.ramGb;
      document.getElementById('ram-label').textContent = p.ramGb + ' GB';
      document.getElementById('autoconnect-chk').checked = p.autoConnectServer !== false;
      document.getElementById('autoupdate-chk').checked = p.autoUpdateEnabled !== false;
      document.getElementById('gh-owner-input').value = p.githubOwner || '';
      document.getElementById('gh-repo-input').value = p.githubRepo || '';
      document.getElementById('mp-url-input').value = p.modpackManifestUrl || '';
      document.getElementById('ch-stable-btn').classList.toggle('active', p.updateChannel !== 'beta');
      document.getElementById('ch-beta-btn').classList.toggle('active', p.updateChannel === 'beta');

      document.getElementById('dock-account').textContent = acc ? ('Microsoft · ' + acc.name) : 'Cuenta Microsoft · Inicia sesión al jugar';
      document.getElementById('ms-account-status').textContent = acc ? ('Conectado como ' + acc.name) : 'No iniciada (se abrirá al pulsar Jugar)';
      document.getElementById('ms-logout-btn').style.display = acc ? 'inline-block' : 'none';
      document.getElementById('ms-storage-note').textContent = appState.safeStorageAvailable
        ? 'Credenciales cifradas con Electron safeStorage (sin texto plano)'
        : 'safeStorage no disponible en este equipo (sesión solo en memoria RAM)';

      renderMods();
      renderModpackBackups();
      renderAddonCategories();
      renderAddons();
      renderNews();
      renderUpdater(appState.updater);
    }

    function renderUpdater(u) {
      if (!u) return;
      const distLabel = u.distribution === 'portable' ? 'Portable x64 (actualización manual asistida)' : 'NSIS por usuario (electron-updater)';
      document.getElementById('upd-settings-summary').textContent =
        'Launcher v' + escapeHtml(u.currentVersion) + ' · Canal ' + escapeHtml(u.channel) + ' · ' + distLabel;
      document.getElementById('upd-settings-msg').textContent = u.message || '';
      document.getElementById('upd-last-check').textContent =
        'Última comprobación: ' + (u.lastCheckedAt ? new Date(u.lastCheckedAt).toLocaleString('es-ES') : 'sin comprobar todavía');

      const histEl = document.getElementById('upd-history-list');
      const hist = u.history || [];
      histEl.innerHTML = hist.length === 0
        ? 'Sin actualizaciones registradas todavía.'
        : hist.slice(0, 6).map((h) =>
            '<div style="padding:6px 0; border-bottom:1px solid rgba(255,255,255,0.05);">' +
              '<span class="mono" style="color:#e5c57f;">' + escapeHtml(h.fromVersion) + ' → ' + escapeHtml(h.toVersion) + '</span> · ' +
              '<span>' + escapeHtml(h.status) + '</span> · ' +
              '<span style="color:#a79ab9;">' + escapeHtml(h.summary || '') + '</span>' +
            '</div>'
          ).join('');

      const settingsActions = document.getElementById('upd-settings-actions');
      if (settingsActions) {
        const hasAction = ['available', 'downloading', 'downloaded'].includes(u.status);
        settingsActions.style.display = hasAction ? 'flex' : 'none';
        document.getElementById('upd-settings-download-btn').style.display = u.status === 'available' ? 'inline-block' : 'none';
        document.getElementById('upd-settings-cancel-btn').style.display = u.status === 'downloading' ? 'inline-block' : 'none';
        document.getElementById('upd-settings-install-btn').style.display = u.status === 'downloaded' ? 'inline-block' : 'none';
      }

      const banner = document.getElementById('update-banner');
      const showBanner = !updateBannerPostponed && ['available', 'downloading', 'verifying', 'downloaded'].includes(u.status);
      banner.classList.toggle('visible', showBanner);
      if (showBanner) {
        document.getElementById('upd-banner-title').textContent = 'Yuyelight ' + (u.availableVersion || '');
        document.getElementById('upd-banner-notes').textContent = u.releaseNotes || u.message || '';
        document.getElementById('upd-download-btn').style.display = u.status === 'available' ? 'inline-block' : 'none';
        document.getElementById('upd-cancel-btn').style.display = u.status === 'downloading' ? 'inline-block' : 'none';
        document.getElementById('upd-install-btn').style.display = u.status === 'downloaded' ? 'inline-block' : 'none';
        const showBar = u.status === 'downloading' || u.status === 'verifying' || u.status === 'downloaded';
        document.getElementById('upd-banner-bar-wrap').style.display = showBar ? 'block' : 'none';
        document.getElementById('upd-banner-msg').textContent = u.message || '';
        document.getElementById('upd-banner-pct').textContent = (u.downloadPercent || 0) + '%';
        document.getElementById('upd-banner-fill').style.width = (u.downloadPercent || 0) + '%';
      }
    }

    function postponeUpdateBanner() {
      updateBannerPostponed = true;
      document.getElementById('update-banner').classList.remove('visible');
    }

    async function handleCheckUpdates() {
      updateBannerPostponed = false;
      const btn = document.getElementById('upd-check-btn');
      btn.disabled = true;
      btn.textContent = 'Comprobando...';
      try {
        const res = await window.yuyelight.checkUpdates();
        renderUpdater(res);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Buscar actualizaciones';
      }
    }

    async function handleDownloadUpdate() {
      const res = await window.yuyelight.downloadUpdate();
      renderUpdater(res);
    }

    async function handleCancelUpdate() {
      const res = await window.yuyelight.cancelUpdateDownload();
      renderUpdater(res);
    }

    async function handleInstallUpdate() {
      const res = await window.yuyelight.installUpdateNow();
      if (!res.ok && res.error) {
        document.getElementById('upd-banner-notes').textContent = res.error;
      }
    }

    async function setUpdateChannel(ch) {
      document.getElementById('ch-stable-btn').classList.toggle('active', ch === 'stable');
      document.getElementById('ch-beta-btn').classList.toggle('active', ch === 'beta');
      const res = await window.yuyelight.saveUpdaterSettings({ channel: ch });
      renderUpdater(res);
    }

    async function persistUpdaterSettings() {
      const res = await window.yuyelight.saveUpdaterSettings({
        autoUpdateEnabled: document.getElementById('autoupdate-chk').checked,
        githubOwner: document.getElementById('gh-owner-input').value.trim(),
        githubRepo: document.getElementById('gh-repo-input').value.trim(),
        modpackManifestUrl: document.getElementById('mp-url-input').value.trim(),
      });
      renderUpdater(res);
    }

    async function handleMsLogin() {
      await window.yuyelight.loginMicrosoft();
      await loadState();
    }

    async function handleMsLogout() {
      await window.yuyelight.logoutMicrosoft();
      await loadState();
    }

    async function persistPrefs() {
      await window.yuyelight.savePrefs({
        ramGb: Number(document.getElementById('ram-range').value),
        autoConnectServer: document.getElementById('autoconnect-chk').checked,
      });
      await loadState();
    }

    function renderMods() {
      const el = document.getElementById('mods-list');
      const sum = appState.modpackSummary || { verifiedCount: 0, totalCount: appState.mods.length, packVersion: '1.0.0', extraFiles: [] };
      const extraNote = sum.extraFiles && sum.extraFiles.length > 0 ? ' · ' + sum.extraFiles.length + ' .jar extra' : '';
      document.getElementById('mods-summary').textContent =
        'Homestead Colonies v' + sum.packVersion + ' · ' + sum.verifiedCount + '/' + sum.totalCount + ' mods verificados SHA-1' + extraNote;

      el.innerHTML = appState.mods.map((m) => {
        const badgeColor = m.verified ? '#22c55e' : m.status === 'missing' ? '#e5c57f' : '#f87171';
        const badgeText = m.verified ? 'Verificado SHA-1' : m.status === 'missing' ? 'Se instalará al jugar' : 'Se reparará al jugar';
        const sideLabel = m.side === 'client' ? 'Solo cliente' : 'Cliente y servidor';
        const depLabel = m.isDependency ? ' · Dependencia' : (m.dependencies && m.dependencies.length ? ' · Req: ' + m.dependencies.join(', ') : '');
        return '<div class="list-row">' +
          '<div><strong>' + escapeHtml(m.name) + '</strong> <span class="mono" style="font-size:11px; color:#8a7f9b;">v' + escapeHtml(m.version || '') + ' · ' + sideLabel + escapeHtml(depLabel) + '</span><div style="font-size:12px; color:#9d90b2; margin-top:2px;">' + escapeHtml(m.description || '') + '</div></div>' +
          '<span class="mono" style="font-size:11px; color:' + badgeColor + '; flex-shrink:0;">' + badgeText + '</span>' +
        '</div>';
      }).join('');
    }

    function renderModpackBackups() {
      const el = document.getElementById('mp-backups-list');
      const list = appState.modpackBackups || [];
      if (list.length === 0) {
        el.textContent = 'Todavía no hay copias de seguridad anteriores.';
        return;
      }
      el.innerHTML = list.map((b) =>
        '<div class="list-row">' +
          '<div><strong class="mono" style="color:#faf6ee;">v' + escapeHtml(b.fromVersion) + '</strong> <span class="mono" style="font-size:11px; color:#8a7f9b;">· ' + b.copiedFiles + ' mods · ' + escapeHtml(new Date(b.createdAt).toLocaleString('es-ES')) + '</span></div>' +
          '<button class="btn-ghost" onclick="handleRestoreBackup(\\'' + escapeHtml(b.backupId) + '\\')">Restaurar</button>' +
        '</div>'
      ).join('');
    }

    async function handleRepairModpack() {
      const btn = document.getElementById('mp-repair-btn');
      const panel = document.getElementById('mp-update-panel');
      btn.disabled = true;
      btn.textContent = 'Verificando...';
      try {
        const res = await window.yuyelight.repairModpack();
        panel.style.display = 'block';
        if (res && res.ok && res.summary) {
          panel.innerHTML =
            '<div style="font-size:12px; color:#22c55e;">Integridad comprobada: ' +
            res.summary.verifiedCount + '/' + res.summary.totalCount +
            ' mods oficiales de Homestead Colonies v' + escapeHtml(res.summary.packVersion) +
            ' verificados por SHA-1. Tus mundos y configuraciones se mantienen intactos.</div>';
        } else if (res && res.error) {
          panel.innerHTML = '<div style="font-size:12px; color:#f87171;">' + escapeHtml(res.error) + '</div>';
        }
        await loadState();
      } finally {
        btn.disabled = false;
        btn.textContent = 'Verificar / Reparar 26 mods';
      }
    }

    async function handleCheckModpackUpdate() {
      const panel = document.getElementById('mp-update-panel');
      panel.style.display = 'block';
      panel.innerHTML = '<div class="mono" style="font-size:12px; color:#e5c57f;">Comprobando manifiesto del modpack...</div>';
      const res = await window.yuyelight.checkModpackUpdate();
      if (!res.ok) {
        panel.innerHTML = '<div style="color:#f87171; font-size:12px;">' + escapeHtml(res.error) + '</div>';
        return;
      }
      if (!res.configured || res.usingLocalManifest) {
        panel.innerHTML = '<div style="font-size:12px; color:#22c55e;">' + escapeHtml(res.message) + '</div>';
        return;
      }
      if (!res.updateAvailable) {
        panel.innerHTML = '<div style="font-size:12px; color:#22c55e;">Homestead Colonies v' + escapeHtml(res.currentVersion) + ' está actualizado (sin cambios pendientes).</div>';
        return;
      }
      const d = res.diff;
      const changesCount = d.added.length + d.updated.length + d.removed.length;
      panel.innerHTML =
        '<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px;">' +
          '<div>' +
            '<div class="kicker" style="color:#e5c57f;">Nueva versión del modpack disponible</div>' +
            '<div class="serif" style="font-size:20px;">Homestead Colonies v' + escapeHtml(res.currentVersion) + ' → v' + escapeHtml(res.targetVersion) + '</div>' +
            '<div class="mono" style="font-size:11px; color:#c8bdd9; margin-top:6px;">Cambios: ' + changesCount + ' mods (' + d.added.length + ' nuevos, ' + d.updated.length + ' actualizados, ' + d.removed.length + ' eliminados) · Descarga diferencial: ' + formatBytes(d.totalDownloadBytes) + '</div>' +
            (d.affectedDependencies.length ? '<div class="mono" style="font-size:11px; color:#e5c57f; margin-top:4px;">Dependencias afectadas: ' + escapeHtml(d.affectedDependencies.join(', ')) + '</div>' : '') +
          '</div>' +
          '<button class="btn-gold" onclick="handleApplyModpackUpdate()">Crear copia y actualizar</button>' +
        '</div>';
    }

    async function handleApplyModpackUpdate() {
      const panel = document.getElementById('mp-update-panel');
      panel.innerHTML = '<div class="mono" style="font-size:12px; color:#e5c57f;">Creando copia de seguridad y descargando únicamente los mods modificados...</div>';
      const res = await window.yuyelight.applyModpackUpdate();
      if (res.ok) {
        panel.innerHTML = '<div style="font-size:12px; color:#22c55e;">Modpack actualizado a v' + escapeHtml(res.packVersion) + ' (' + res.downloadedCount + ' descargados, ' + res.skippedCount + ' conservados sin descargar).</div>';
      } else {
        panel.innerHTML = '<div style="font-size:12px; color:#f87171;">Error actualizando modpack' + (res.rolledBack ? ' (revertido automáticamente a la versión anterior)' : '') + ': ' + escapeHtml(res.error) + '</div>';
      }
      await loadState();
    }

    async function handleRestoreBackup(backupId) {
      const res = await window.yuyelight.restoreModpackBackup(backupId);
      const panel = document.getElementById('mp-update-panel');
      panel.style.display = 'block';
      panel.innerHTML = res.ok
        ? '<div style="font-size:12px; color:#22c55e;">Versión v' + escapeHtml(res.restoredVersion) + ' restaurada correctamente conservando tus mundos y configuraciones.</div>'
        : '<div style="font-size:12px; color:#f87171;">' + escapeHtml(res.error) + '</div>';
      await loadState();
    }

    function renderAddonCategories() {
      const el = document.getElementById('addons-cats');
      const cats = ['Todas', ...ADDON_CATEGORIES];
      el.innerHTML = cats.map((cat) =>
        '<button class="cat-btn ' + (activeAddonCategory === cat ? 'active' : '') + '" onclick="selectAddonCategory(\\'' + escapeHtml(cat) + '\\')">' + escapeHtml(cat) + '</button>'
      ).join('');
    }

    function selectAddonCategory(cat) {
      activeAddonCategory = cat;
      renderAddonCategories();
      renderAddons();
    }

    function renderAddons() {
      const grid = document.getElementById('addons-grid');
      const query = (document.getElementById('addons-search').value || '').trim().toLowerCase();
      const items = (appState.addons || []).filter((a) => {
        if (activeAddonCategory !== 'Todas' && a.category !== activeAddonCategory) return false;
        if (query && !(a.name + ' ' + a.author + ' ' + a.description).toLowerCase().includes(query)) return false;
        return true;
      });
      if (items.length === 0) {
        grid.innerHTML = '<div class="panel" style="grid-column:1/-1; color:#9d90b2; font-size:13px;">No hay addons que coincidan con este filtro.</div>';
        return;
      }
      grid.innerHTML = items.map((a) => {
        const compat = a.compatibility || { compatible: true, reasons: [] };
        const deps = (a.dependencies && a.dependencies.length) ? a.dependencies.join(', ') : 'Ninguna';
        const statusColor = a.installed ? '#22c55e' : compat.compatible ? '#9d90b2' : '#f87171';
        const statusText = a.installed ? 'Instalado' : compat.compatible ? 'No instalado' : 'Incompatible';
        const btnHtml = a.installed
          ? '<button class="btn-ghost" onclick="handleUninstallAddon(\\'' + escapeHtml(a.id) + '\\')">Desinstalar</button>'
          : '<button class="btn-gold" ' + (compat.compatible ? '' : 'disabled') + ' onclick="handleInstallAddon(\\'' + escapeHtml(a.id) + '\\')">Instalar</button>';
        return '<div class="addon-card">' +
          '<div>' +
            '<div class="addon-head">' +
              '<img class="addon-thumb" src="' + escapeHtml(a.imageUrl) + '" alt="' + escapeHtml(a.name) + '" />' +
              '<div style="flex:1; min-width:0;">' +
                '<div style="display:flex; justify-content:space-between; gap:8px; align-items:baseline;">' +
                  '<strong style="font-size:14px;">' + escapeHtml(a.name) + '</strong>' +
                  '<span class="mono" style="font-size:10px; color:' + statusColor + ';">' + statusText + '</span>' +
                '</div>' +
                '<div class="mono" style="font-size:10px; color:#e5c57f; margin-top:2px;">' + escapeHtml(a.category) + ' · v' + escapeHtml(a.version) + ' · ' + escapeHtml(a.author) + '</div>' +
              '</div>' +
            '</div>' +
            '<p style="font-size:12px; color:#c8bdd9; line-height:1.5; margin-top:10px;">' + escapeHtml(a.description) + '</p>' +
            '<div class="mono" style="font-size:10px; color:#8a7f9b; margin-top:10px; line-height:1.6;">' +
              'Compatibilidad: MC ' + escapeHtml(a.minecraftVersion || '1.21.1') + ' · ' + escapeHtml(a.loader || 'NeoForge') + ' ' + escapeHtml(a.minLoaderVersion || '21.1.0') + '+<br />' +
              'Dependencias: ' + escapeHtml(deps) + ' · Tamaño: ' + formatBytes(a.sizeBytes) + ' · Proveedor: ' + escapeHtml(a.sourceName || a.provider || 'Modrinth') +
            '</div>' +
            (!compat.compatible ? '<div style="font-size:11px; color:#f87171; margin-top:6px;">' + escapeHtml(compat.reasons.join(' ')) + '</div>' : '') +
          '</div>' +
          '<div style="display:flex; justify-content:flex-end; gap:8px;">' + btnHtml + '</div>' +
        '</div>';
      }).join('');
    }

    async function handleInstallAddon(addonId) {
      const fb = document.getElementById('addons-feedback');
      fb.style.display = 'block';
      fb.style.color = '#e5c57f';
      fb.innerHTML = 'Resolviendo enlace oficial y verificando integridad SHA-1/SHA-512... <button class="btn-ghost" style="margin-left:8px; padding:4px 10px;" onclick="handleCancelAddonDownload()">Cancelar</button>';
      const res = await window.yuyelight.installOptionalAddon(addonId);
      if (res.ok) {
        fb.style.color = '#22c55e';
        fb.textContent = 'Instalado y verificado (' + escapeHtml(res.provider || '') + '): ' + escapeHtml(res.fileName || '') + ' (' + formatBytes(res.sizeBytes || 0) + ') sin modificar los 26 mods oficiales.';
      } else {
        fb.style.color = '#f87171';
        fb.textContent = res.error || 'No se pudo instalar el addon.';
      }
      await loadState();
    }

    async function handleCancelAddonDownload() {
      await window.yuyelight.cancelAddonDownload();
    }

    async function handleUninstallAddon(addonId) {
      const fb = document.getElementById('addons-feedback');
      fb.style.display = 'block';
      const res = await window.yuyelight.uninstallOptionalAddon(addonId);
      fb.style.color = res.ok ? '#22c55e' : '#f87171';
      fb.textContent = res.ok ? 'Addon desinstalado correctamente.' : (res.error || 'No se pudo desinstalar.');
      await loadState();
    }

    function renderNews() {
      document.getElementById('home-news-list').innerHTML = NEWS.slice(0, 3).map((n) =>
        '<div class="list-row" style="cursor:pointer;" onclick="switchTab(\\'novedades\\')">' +
          '<span><span class="mono" style="font-size:11px; color:#8a7f9b; margin-right:12px;">' + escapeHtml(n.dateLabel) + '</span>' + escapeHtml(n.title) + '</span>' +
          '<span style="color:#e5c57f;">↗</span>' +
        '</div>'
      ).join('');
      document.getElementById('full-news-list').innerHTML = NEWS.map((n) =>
        '<div style="padding:16px 0; border-bottom:1px solid rgba(255,255,255,0.06);">' +
          '<div class="mono" style="font-size:11px; color:#e5c57f;">' + escapeHtml(n.dateLabel) + ' · ' + escapeHtml(n.category) + '</div>' +
          '<h3 class="serif" style="font-size:22px; margin:6px 0 10px;">' + escapeHtml(n.title) + '</h3>' +
          n.body.map((p) => '<p style="font-size:14px; color:#d8cfe4; line-height:1.65; margin-bottom:8px;">' + escapeHtml(p) + '</p>').join('') +
        '</div>'
      ).join('');
    }

    async function runDiag() {
      const btn = document.getElementById('diag-btn');
      const out = document.getElementById('diag-results');
      btn.disabled = true;
      btn.textContent = 'Comprobando...';
      out.textContent = 'Analizando Java 21, safeStorage, NeoForge, 26 mods SHA-1 y conexión TCP...';
      try {
        const res = await window.yuyelight.runDiagnostics();
        out.innerHTML = (res.checks || []).map((c) => {
          const color = c.status === 'ok' ? '#22c55e' : c.status === 'warn' ? '#e5c57f' : '#f87171';
          const tag = c.status === 'ok' ? 'OK' : c.status === 'warn' ? 'AVISO' : 'ERROR';
          return '<div class="diag-item">' +
            '<div><div style="font-weight:600; color:#faf6ee;">' + escapeHtml(c.label) + '</div><div style="color:#9d90b2; margin-top:2px;">' + escapeHtml(c.detail) + '</div></div>' +
            '<span class="mono" style="font-size:11px; color:' + color + '; flex-shrink:0;">' + tag + '</span>' +
          '</div>';
        }).join('');
      } catch (err) {
        out.textContent = 'Error ejecutando diagnóstico: ' + (err && err.message ? err.message : err);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Ejecutar diagnóstico';
      }
    }

    async function copyIp() {
      const txt = document.getElementById('server-ip-text').textContent;
      await navigator.clipboard.writeText(txt);
      const btn = document.getElementById('copy-ip-btn');
      btn.textContent = 'Copiada';
      setTimeout(() => { btn.textContent = 'Copiar'; }, 1800);
    }

    async function handleLaunch() {
      const btn = document.getElementById('play-btn');
      btn.disabled = true;
      btn.textContent = 'INICIANDO...';
      document.getElementById('progress-box').classList.add('visible');
      const res = await window.yuyelight.launchGame();
      if (!res.ok) {
        btn.disabled = false;
        btn.textContent = 'JUGAR ▶';
      }
      await loadState();
    }

    window.yuyelight.onProgress((p) => {
      const box = document.getElementById('progress-box');
      box.classList.add('visible');
      document.getElementById('prog-stage').textContent = p.stage;
      document.getElementById('prog-detail').textContent = p.detail || '';
      document.getElementById('prog-pct').textContent = p.percent + '%';
      document.getElementById('prog-fill').style.width = p.percent + '%';
      const btn = document.getElementById('play-btn');
      if (p.status === 'idle' || p.status === 'error') {
        btn.disabled = false;
        btn.textContent = 'JUGAR ▶';
      } else if (p.status === 'launched') {
        btn.textContent = 'JUGANDO';
      }
    });

    window.yuyelight.onUpdateStatus((status) => {
      renderUpdater(status);
    });

    loadState();
  </script>
</body>
</html>`;
}

function buildPortableNodeSnippet(): string[] {
  return [
    'set "RUNTIME_DIR=%~dp0.runtime"',
    'set "NODE_VER=v22.14.0"',
    'set "NODE_DIR=%RUNTIME_DIR%\\node-%NODE_VER%-win-x64"',
    'set "NODE_ZIP=%RUNTIME_DIR%\\node.zip"',
    'set "NODE_URL=https://nodejs.org/dist/%NODE_VER%/node-%NODE_VER%-win-x64.zip"',
    'set "NPM_CMD=npm"',
    '',
    'if exist "%NODE_DIR%\\node.exe" (',
    '  set "PATH=%NODE_DIR%;%PATH%"',
    '  set "NPM_CMD=%NODE_DIR%\\npm.cmd"',
    '  goto :NODE_READY',
    ')',
    '',
    'where node >nul 2>&1',
    'if not errorlevel 1 goto :NODE_READY',
    '',
    'echo ====================================================================',
    'echo   Preparando motor portatil de Yuyelight Launcher (solo 1a vez)...',
    'echo   No necesitas instalar Node.js ni programas adicionales.',
    'echo ====================================================================',
    'if not exist "%RUNTIME_DIR%" mkdir "%RUNTIME_DIR%"',
    '',
    'echo [1/3] Descargando motor portatil ligero (~28 MB)...',
    'where curl.exe >nul 2>&1',
    'if not errorlevel 1 (',
    '  curl.exe -L --fail --progress-bar -o "%NODE_ZIP%" "%NODE_URL%"',
    ') else (',
    '  powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri \'%NODE_URL%\' -OutFile \'%NODE_ZIP%\'"',
    ')',
    'if not exist "%NODE_ZIP%" (',
    '  echo Error: No se pudo descargar el motor portatil. Comprueba tu conexion a internet.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'echo [2/3] Extrayendo motor portatil...',
    'where tar.exe >nul 2>&1',
    'if not errorlevel 1 (',
    '  tar.exe -xf "%NODE_ZIP%" -C "%RUNTIME_DIR%"',
    ') else (',
    '  powershell -NoProfile -Command "Expand-Archive -Force -Path \'%NODE_ZIP%\' -DestinationPath \'%RUNTIME_DIR%\'"',
    ')',
    'del /q "%NODE_ZIP%" >nul 2>&1',
    '',
    'if not exist "%NODE_DIR%\\node.exe" (',
    '  echo Error: No se pudo extraer el motor portatil en "%RUNTIME_DIR%".',
    '  pause',
    '  exit /b 1',
    ')',
    'set "PATH=%NODE_DIR%;%PATH%"',
    'set "NPM_CMD=%NODE_DIR%\\npm.cmd"',
    '',
    ':NODE_READY',
  ];
}

function buildStartBat(): string {
  return [
    '@echo off',
    'setlocal EnableExtensions',
    'chcp 65001 >nul',
    'title Yuyelight Launcher - Inicio',
    'cd /d "%~dp0"',
    ...buildPortableNodeSnippet(),
    'if not exist "%~dp0node_modules\\electron\\dist\\electron.exe" (',
    '  echo [3/3] Descargando interfaz grafica de Yuyelight y motor de autenticacion...',
    '  call "%NPM_CMD%" install --no-audit --no-fund',
    '  if errorlevel 1 (',
    '    echo Error instalando los componentes del lanzador.',
    '    pause',
    '    exit /b 1',
    '  )',
    ')',
    'echo Abriendo Yuyelight Launcher...',
    'if exist "%~dp0node_modules\\electron\\dist\\electron.exe" (',
    '  start "" "%~dp0node_modules\\electron\\dist\\electron.exe" .',
    '  exit /b 0',
    ')',
    'call "%NPM_CMD%" start',
  ].join('\r\n');
}

function buildCompileExeBat(): string {
  return [
    '@echo off',
    'setlocal EnableExtensions',
    'chcp 65001 >nul',
    'title Compilar Yuyelight Launcher (.EXE)',
    'cd /d "%~dp0"',
    ...buildPortableNodeSnippet(),
    'echo [1/2] Preparando dependencias de Electron y Electron Builder...',
    'call "%NPM_CMD%" install --no-audit --no-fund',
    'if errorlevel 1 (',
    '  echo Error preparando dependencias.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo [2/2] Compilando instalador NSIS y ejecutable portable (.exe x64)...',
    'call "%NPM_CMD%" run build:exe',
    'if errorlevel 1 (',
    '  echo Error compilando el ejecutable .exe.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo.',
    'echo Listo. Busca tu instalador y portable .EXE dentro de la carpeta "dist".',
    'if exist "dist" explorer "dist"',
    'pause',
  ].join('\r\n');
}

function buildDesktopReadme(config: ServerConfig, modCount: number): string {
  const fullAddress = getExplicitServerAddress(config);
  const launcherVer = getLauncherVersion(config);
  return [
    `YUYELIGHT LAUNCHER — ${config.serverName} (Versión Escritorio ${launcherVer})`,
    '='.repeat(68),
    '',
    `Launcher:    v${launcherVer} (auto-actualizable en edición NSIS con electron-updater)`,
    `Modpack:     Homestead Colonies v${config.packVersion} (actualización independiente)`,
    `Servidor:    ${fullAddress}`,
    `Minecraft:   ${config.minecraftVersion} (${config.loader} ${config.loaderVersion})`,
    `Mods:        ${modCount} mods oficiales verificados con SHA-1 y tamaño`,
    'Cuenta:      Microsoft oficial (cifrada con Electron safeStorage)',
    '',
    'AUTO-UPDATER, MODPACK INDEPENDIENTE Y ADDONS',
    '--------------------------------------------',
    '• Distribución principal: Windows NSIS por usuario (perMachine: false, sin permisos de administrador).',
    '• Distribución alternativa: Windows Portable x64 (electron-updater no reemplaza automáticamente el portable).',
    '• Consulta docs/PUBLICACION-VERSIONES.md para configurar YUYELIGHT_GH_OWNER, YUYELIGHT_GH_REPO y GH_TOKEN.',
    '• Las actualizaciones del launcher y del modpack conservan siempre tu sesión Microsoft, preferencias,',
    '  mundos (saves/), capturas (screenshots/), options.txt, config/ y addons opcionales.',
    '',
    'USO RAPIDO EN WINDOWS (SIN INSTALAR NODE.JS NI JAVA)',
    '----------------------------------------------------',
    '• Para abrir el launcher: doble clic en "Iniciar-Yuyelight-Launcher.bat".',
    '• Para generar el instalador NSIS y el portable .exe (x64):',
    '  doble clic en "Crear-Instalador-EXE.bat" (los .exe se guardan en la carpeta "dist").',
    '',
  ].join('\n');
}

export interface DesktopLauncherPreloadedAssets {
  bannerBytes?: Uint8Array;
  optionsText?: string;
}

export function createDesktopLauncherZip(
  config: ServerConfig,
  selectedAddons: AddonEntry[],
  news: ColonyNewsPost[],
  assets?: DesktopLauncherPreloadedAssets
): { zip: JSZip; archiveName: string } {
  const zip = new JSZip();
  const slug = sanitizeSlug(config.serverName);
  const launcherVersion = getLauncherVersion(config);
  const archiveName = `Yuyelight-Launcher-Desktop-${slug}-v${sanitizeSlug(launcherVersion)}.zip`;
  const fullAddress = getExplicitServerAddress(config);

  zip.file('package.json', buildDesktopPackageJson(config));
  zip.file('electron-builder.config.cjs', buildElectronBuilderConfigCjs());
  zip.file('electron/preload.cjs', buildPreloadCjs());
  zip.file('electron/main.cjs', buildMainCjs());
  zip.file('electron/updaterCore.cjs', buildUpdaterCoreCjs());
  zip.file('electron/modpackCore.cjs', buildModpackCoreCjs());
  zip.file('electron/addonsCore.cjs', buildAddonsCoreCjs());
  zip.file('electron/downloadEngine.cjs', buildDownloadEngineCjs());
  zip.file('app/index.html', buildDesktopIndexHtml(config, news));
  zip.file('Iniciar-Yuyelight-Launcher.bat', buildStartBat());
  zip.file('Crear-Instalador-EXE.bat', buildCompileExeBat());
  zip.file('LEEME-EXE.txt', buildDesktopReadme(config, selectedAddons.length));
  zip.file('.github/workflows/release-windows.yml', buildReleaseWorkflowYml());
  zip.file('docs/PUBLICACION-VERSIONES.md', buildPublishingDocsMd());
  zip.file('CHANGELOG.md', buildChangelogMd());
  zip.file(
    '.env.example',
    [
      'YUYELIGHT_GH_OWNER=albertoandresri-byte',
      'YUYELIGHT_GH_REPO=yuyelot',
      'YUYELIGHT_UPDATE_CHANNEL=stable',
      '# Manifiesto remoto HTTPS oficial del modpack (respaldo automático en config/pack.json)',
      'YUYELIGHT_MODPACK_MANIFEST_URL=https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json',
      '',
    ].join('\n')
  );

  const packJson = {
    slug,
    serverName: config.serverName,
    serverIp: config.serverIp,
    serverPort: config.serverPort || '25565',
    serverAddress: fullAddress,
    edition: config.edition,
    minecraftVersion: config.minecraftVersion,
    loader: config.loader,
    loaderVersion: config.loaderVersion,
    loaderId: getLoaderId(config),
    recommendedRamGb: config.recommendedRamGb,
    launcherVersion,
    packVersion: config.packVersion,
    authMode: 'microsoft',
    allowOffline: false,
    autoConnectServer: config.autoConnectServer !== false,
    mods: selectedAddons.map((m) => ({
      id: m.id,
      name: m.name,
      fileName: m.fileName,
      folder: categoryFolder(m.category, config.edition),
      version: m.version,
      sizeBytes: m.sizeBytes,
      sha1: m.sha1 || null,
      sha512: m.sha512 || null,
      side: m.side || 'both',
      isDependency: Boolean(m.isDependency),
      dependencies: m.dependencies || [],
      domainCategory: m.domainCategory || 'Calidad de vida',
      curseForgeProjectId: m.curseForgeProjectId || null,
      curseForgeFileId: m.curseForgeFileId || null,
      author: m.author || '',
      description: m.description || '',
      downloadUrl: m.downloadUrl || null,
    })),
  };
  zip.file('config/pack.json', JSON.stringify(packJson, null, 2));

  const updaterJson = {
    provider: 'github',
    githubOwner: (config.githubOwner || 'albertoandresri-byte').trim(),
    githubRepo: (config.githubRepo || 'yuyelot').trim(),
    channel: config.updateChannel === 'beta' ? 'beta' : 'stable',
    autoUpdateEnabled: config.autoUpdateEnabled !== false,
    modpackManifestUrl: (
      config.modpackManifestUrl ||
      'https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json'
    ).trim(),
  };
  zip.file('config/updater.json', JSON.stringify(updaterJson, null, 2));
  zip.file('config/addons-catalog.json', JSON.stringify(OPTIONAL_ADDONS_CATALOG, null, 2));
  zip.file('assets/servers.dat', buildMinecraftServersDat(config.serverName, fullAddress));

  if (assets?.bannerBytes) {
    zip.file('assets/banner.jpg', assets.bannerBytes);
  }
  if (assets?.optionsText) {
    zip.file('assets/options.txt', assets.optionsText);
  }

  return { zip, archiveName };
}

export async function buildAndDownloadDesktopLauncherZip(
  config: ServerConfig,
  selectedAddons: AddonEntry[],
  news: ColonyNewsPost[],
  onProgress: PackProgressCallback
): Promise<{ archiveName: string; downloadUrl: string }> {
  onProgress({
    stage: 'Generando proyecto Electron (.exe)',
    currentFile: 'electron/main.cjs',
    percent: 15,
    completedFiles: 0,
    totalFiles: selectedAddons.length,
  });

  const { zip, archiveName } = createDesktopLauncherZip(config, selectedAddons, news);

  onProgress({
    stage: 'Incluyendo servers.dat, portada y controles',
    currentFile: 'assets/servers.dat',
    percent: 45,
    completedFiles: Math.floor(selectedAddons.length / 2),
    totalFiles: selectedAddons.length,
  });

  // Banner artwork
  try {
    if (config.customBannerDataUrl) {
      const base64 = config.customBannerDataUrl.split(',')[1];
      if (base64) zip.file('assets/banner.jpg', base64, { base64: true });
    } else {
      const bannerRes = await fetch(HERO_BANNER_URL);
      if (bannerRes.ok) {
        zip.file('assets/banner.jpg', await bannerRes.blob());
      }
    }
  } catch {
    // non-fatal if banner fetch fails
  }

  // options.txt
  try {
    const optRes = await fetch(ATTACHED_OPTIONS_URL);
    if (optRes.ok) {
      zip.file('assets/options.txt', await optRes.text());
    }
  } catch {
    // non-fatal
  }

  // Include any locally uploaded binary mods in assets/overrides/
  for (const addon of selectedAddons) {
    if (addon.sourceType === 'uploaded') {
      const blob = await getAddonBlob(addon.id);
      if (blob) {
        const folder = categoryFolder(addon.category, config.edition);
        zip.file(`assets/overrides/${folder}/${addon.fileName}`, blob);
      }
    }
  }

  onProgress({
    stage: 'Comprimiendo Yuyelight Launcher de Escritorio',
    currentFile: archiveName,
    percent: 82,
    completedFiles: selectedAddons.length,
    totalFiles: selectedAddons.length,
  });

  const zipBlob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (meta) => {
      onProgress({
        stage: 'Comprimiendo Yuyelight Launcher de Escritorio',
        currentFile: archiveName,
        percent: Math.min(99, 82 + Math.round(meta.percent * 0.17)),
        completedFiles: selectedAddons.length,
        totalFiles: selectedAddons.length,
      });
    }
  );

  const downloadUrl = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = archiveName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  onProgress({
    stage: 'Launcher de escritorio (.EXE) listo',
    currentFile: archiveName,
    percent: 100,
    completedFiles: selectedAddons.length,
    totalFiles: selectedAddons.length,
  });

  return { archiveName, downloadUrl };
}
