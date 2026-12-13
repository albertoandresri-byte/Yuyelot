import type { AddonCategory, AddonEntry, ServerConfig } from '../types/launcher';
import {
  HOMESTEAD_COLONIES_MODS,
  HOMESTEAD_SERVER_CONFIG,
} from '../data/homesteadColonies';

const CONFIG_STORAGE_KEY = 'craftgate_server_config_v5';
const ADDONS_STORAGE_KEY = 'craftgate_addons_manifest_v4';
const OPTIONAL_ADDONS_KEY = 'yuyelight_optional_addons_v1';
const UPDATE_HISTORY_KEY = 'yuyelight_update_history_v1';
const DB_NAME = 'craftgate_launcher_blobs';
const DB_VERSION = 1;
const BLOB_STORE = 'addon_files';

export const DEFAULT_SERVER_CONFIG: ServerConfig = HOMESTEAD_SERVER_CONFIG;
export const DEFAULT_SAMPLE_ADDONS: AddonEntry[] = HOMESTEAD_COLONIES_MODS;

function openBlobDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir IndexedDB'));
  });
}

export async function saveAddonBlob(id: string, blob: Blob): Promise<void> {
  const db = await openBlobDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BLOB_STORE, 'readwrite');
    tx.objectStore(BLOB_STORE).put(blob, id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Error guardando archivo en almacenamiento local'));
    };
  });
}

export async function getAddonBlob(id: string): Promise<Blob | null> {
  const db = await openBlobDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const req = tx.objectStore(BLOB_STORE).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Blob | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Error leyendo archivo local'));
    };
  });
}

export async function deleteAddonBlob(id: string): Promise<void> {
  const db = await openBlobDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BLOB_STORE, 'readwrite');
    tx.objectStore(BLOB_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Error eliminando archivo local'));
    };
  });
}

export async function clearAllAddonBlobs(): Promise<void> {
  const db = await openBlobDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BLOB_STORE, 'readwrite');
    tx.objectStore(BLOB_STORE).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Error limpiando archivos locales'));
    };
  });
}

export function loadServerConfig(): ServerConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_SERVER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ServerConfig>;
    return {
      ...DEFAULT_SERVER_CONFIG,
      ...parsed,
      githubOwner: parsed.githubOwner?.trim() || DEFAULT_SERVER_CONFIG.githubOwner,
      githubRepo: parsed.githubRepo?.trim() || DEFAULT_SERVER_CONFIG.githubRepo,
      modpackManifestUrl:
        parsed.modpackManifestUrl?.trim() || DEFAULT_SERVER_CONFIG.modpackManifestUrl,
      authMode: 'microsoft',
    };
  } catch {
    return DEFAULT_SERVER_CONFIG;
  }
}

export function saveServerConfig(config: ServerConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify({ ...config, authMode: 'microsoft' }));
}

export function loadAddonsList(): AddonEntry[] {
  try {
    const raw = localStorage.getItem(ADDONS_STORAGE_KEY);
    if (!raw) return DEFAULT_SAMPLE_ADDONS;
    const parsed = JSON.parse(raw) as AddonEntry[];
    if (!Array.isArray(parsed)) return DEFAULT_SAMPLE_ADDONS;
    return parsed;
  } catch {
    return DEFAULT_SAMPLE_ADDONS;
  }
}

export function saveAddonsList(addons: AddonEntry[]): void {
  localStorage.setItem(ADDONS_STORAGE_KEY, JSON.stringify(addons));
}

export function loadInstalledOptionalAddonIds(): string[] {
  try {
    const raw = localStorage.getItem(OPTIONAL_ADDONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveInstalledOptionalAddonIds(ids: string[]): void {
  localStorage.setItem(OPTIONAL_ADDONS_KEY, JSON.stringify(ids));
}

export function loadUpdateHistory(): import('../types/launcher').UpdateHistoryEntry[] {
  try {
    const raw = localStorage.getItem(UPDATE_HISTORY_KEY);
    if (!raw) {
      return [
        {
          id: 'hist-1-2-0',
          date: '2026-12-13',
          scope: 'launcher',
          fromVersion: '1.0.0',
          toVersion: '1.2.0',
          channel: 'stable',
          status: 'installed',
          summary:
            'Autoactualizador electron-updater, actualizador independiente del modpack y catálogo Addons.',
        },
      ];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUpdateHistory(
  entries: import('../types/launcher').UpdateHistoryEntry[]
): void {
  localStorage.setItem(UPDATE_HISTORY_KEY, JSON.stringify(entries.slice(0, 30)));
}

export function detectAddonCategory(fileName: string): AddonCategory {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mcaddon') || lower.endsWith('.mcpack') || lower.endsWith('.mcworld')) {
    return 'addon';
  }
  if (lower.endsWith('.jar')) {
    return 'mod';
  }
  if (lower.includes('shader') || lower.includes('bsl') || lower.includes('complementary') || lower.includes('iris')) {
    return 'shader';
  }
  if (lower.endsWith('.zip') && (lower.includes('resource') || lower.includes('texture') || lower.includes('pack'))) {
    return 'resourcepack';
  }
  if (
    lower.endsWith('.toml') ||
    lower.endsWith('.cfg') ||
    lower.endsWith('.json') ||
    lower.endsWith('.json5') ||
    lower.endsWith('.properties')
  ) {
    return 'config';
  }
  if (lower.endsWith('.zip')) {
    return 'resourcepack';
  }
  return 'addon';
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function categoryLabel(category: AddonCategory): string {
  switch (category) {
    case 'addon':
      return 'Addon';
    case 'mod':
      return 'Mod';
    case 'resourcepack':
      return 'Texturas';
    case 'shader':
      return 'Shaders';
    case 'config':
      return 'Configuración';
  }
}

export function categoryFolder(category: AddonCategory, edition: 'java' | 'bedrock'): string {
  if (edition === 'bedrock') {
    if (category === 'resourcepack') return 'resource_packs';
    if (category === 'config') return 'config';
    return 'addons';
  }
  switch (category) {
    case 'addon':
    case 'mod':
      return 'mods';
    case 'resourcepack':
      return 'resourcepacks';
    case 'shader':
      return 'shaderpacks';
    case 'config':
      return 'config';
  }
}
