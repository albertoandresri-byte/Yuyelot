/**
 * Generates electron/downloadEngine.cjs — the unified, provider-aware, safe atomic download engine
 * for Yuyelight Launcher Desktop 1.2.0:
 * - Official Modrinth API v2 resolver (filtered strictly by Minecraft 1.21.1 + NeoForge)
 * - Official CurseForge API v1 resolver (GET /v1/mods/{modId}/files/{fileId}/download-url with x-api-key or backend proxy)
 * - Structured HTTP diagnostics distinguishing 400, 401, 403, 404, 429, 500 with provider, file, code, and probable cause
 * - Safe atomic downloads (.part temp file, HTTP Range resume, size + SHA-1/SHA-512 verification, cancellation, retries)
 */

export function buildDownloadEngineCjs(): string {
  return `const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');

const USER_AGENT = 'YuyelightLauncher/1.2.0 (https://github.com/albertoandresri-byte/Yuyelot)';
const MODRINTH_API_BASE = 'https://api.modrinth.com/v2';
const CURSEFORGE_API_BASE = 'https://api.curseforge.com';
const CURSEFORGE_GAME_ID_MINECRAFT = 432;
const CURSEFORGE_LOADER_NEOFORGE = 6;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function safeJoinInside(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('[DESCARGA] Ruta fuera del directorio permitido bloqueada.');
  }
  return resolved;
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

/**
 * Classifies HTTP status codes cleanly with provider, file, exact HTTP code, and probable cause.
 */
function classifyHttpStatus(provider, fileName, statusCode, extraDetail = '') {
  const prov = provider || 'HTTPS';
  const file = fileName || 'archivo';
  const code = Number(statusCode) || 0;
  let cause = 'Error inesperado del servidor remoto.';

  switch (code) {
    case 400:
      cause =
        'Solicitud inválida (parámetros, projectId/fileId o filtros de Minecraft 1.21.1/NeoForge mal formados).';
      break;
    case 401:
      cause =
        prov === 'CurseForge'
          ? 'CurseForge rechazó la autenticación (falta x-api-key o la clave API no es válida).'
          : 'El proveedor exige autenticación válida para este recurso.';
      break;
    case 403:
      cause =
        prov === 'CurseForge'
          ? 'Acceso denegado por CurseForge: falta clave API autorizada (CURSEFORGE_API_KEY) en el backend/entorno o el autor desactivó descargas externas.'
          : 'Acceso denegado por el servidor o CDN del proveedor.';
      break;
    case 404:
      cause =
        prov === 'Modrinth'
          ? 'Proyecto o versión compatible con Minecraft 1.21.1 + NeoForge no encontrada en Modrinth.'
          : prov === 'CurseForge'
            ? 'Mod o fileId no encontrado en CurseForge (puede haberse retirado o cambiado de archivo).'
            : 'Archivo no encontrado en la URL indicada.';
      break;
    case 429:
      cause =
        'Límite de peticiones alcanzado en ' +
        prov +
        ' (rate limit). Espera unos segundos y vuelve a intentarlo.';
      break;
    case 500:
    case 502:
    case 503:
    case 504:
      cause =
        'Error interno o indisponibilidad temporal del servidor de ' +
        prov +
        '. Intenta de nuevo en unos instantes.';
      break;
    default:
      if (code >= 500) {
        cause = 'Fallo interno del servidor de ' + prov + ' (HTTP ' + code + ').';
      }
      break;
  }

  const suffix = extraDetail ? ' Detalle: ' + extraDetail : '';
  const message =
    '[' + prov + ' | HTTP ' + code + '] ' + file + ' — ' + cause + suffix;
  const err = new Error(message);
  err.name = 'HttpDownloadError';
  err.provider = prov;
  err.fileName = file;
  err.statusCode = code;
  err.probableCause = cause;
  err.retryable = code === 429 || code >= 500;
  return err;
}

function assertSafeDownloadUrl(rawUrl, allowLocalhostForTests = false) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('[DESCARGA] URL mal formada: ' + String(rawUrl));
  }
  if (parsed.protocol === 'https:') return parsed;
  if (
    allowLocalhostForTests &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  ) {
    return parsed;
  }
  throw new Error('[DESCARGA] Solo se permiten descargas HTTPS seguras.');
}

function requestJson({
  url,
  provider,
  fileName,
  headers = {},
  timeoutMs = 20000,
  allowLocalhostForTests = false,
  redirects = 0,
}) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) {
      return reject(new Error('[' + provider + '] Demasiadas redirecciones consultando ' + fileName));
    }
    let parsed;
    try {
      parsed = assertSafeDownloadUrl(url, allowLocalhostForTests);
    } catch (err) {
      return reject(err);
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      url,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          ...headers,
        },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          return resolve(
            requestJson({
              url: next,
              provider,
              fileName,
              headers,
              timeoutMs,
              allowLocalhostForTests,
              redirects: redirects + 1,
            })
          );
        }

        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            let apiMsg = '';
            try {
              const parsedErr = JSON.parse(body);
              apiMsg = parsedErr.description || parsedErr.error || parsedErr.message || '';
            } catch {}
            const httpErr = classifyHttpStatus(provider, fileName, res.statusCode, apiMsg);
            if (res.headers['retry-after']) {
              httpErr.retryAfterSec = Number(res.headers['retry-after']) || 2;
            }
            return reject(httpErr);
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('[' + provider + '] Respuesta JSON inválida para ' + fileName));
          }
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('[' + provider + '] Tiempo de espera agotado consultando ' + fileName));
    });
    req.on('error', (err) => {
      reject(new Error('[' + provider + '] Error de red consultando ' + fileName + ': ' + err.message));
    });
  });
}

/**
 * Official Modrinth API v2 version resolver.
 * Strictly filters by Minecraft 1.21.1 + NeoForge (or Minecraft 1.21.1 for resourcepacks).
 * Never reuses CurseForge links.
 */
async function resolveModrinthAddon({
  projectId,
  slug,
  name,
  minecraftVersion = '1.21.1',
  loader = 'NeoForge',
  projectType = 'mod',
  apiBaseUrl = MODRINTH_API_BASE,
  allowLocalhostForTests = false,
}) {
  const idOrSlug = String(projectId || slug || '').trim();
  if (!idOrSlug) {
    throw classifyHttpStatus('Modrinth', name || 'addon', 400, 'Falta modrinthProjectId o modrinthSlug.');
  }

  const normalizedLoader = String(loader || 'neoforge').toLowerCase();
  const isResourcePack = projectType === 'resourcepack';
  const params = new URLSearchParams();
  params.set('game_versions', JSON.stringify([minecraftVersion]));
  if (!isResourcePack) {
    params.set('loaders', JSON.stringify([normalizedLoader]));
  }

  const url =
    apiBaseUrl.replace(/\\/+$/, '') +
    '/project/' +
    encodeURIComponent(idOrSlug) +
    '/version?' +
    params.toString();

  const versions = await requestJson({
    url,
    provider: 'Modrinth',
    fileName: name || idOrSlug,
    allowLocalhostForTests,
  });

  if (!Array.isArray(versions) || versions.length === 0) {
    throw classifyHttpStatus(
      'Modrinth',
      name || idOrSlug,
      404,
      'Sin versiones compatibles para Minecraft ' +
        minecraftVersion +
        (isResourcePack ? '' : ' + ' + loader) +
        '.'
    );
  }

  // Prefer release > beta > alpha while preserving API ordering (newest first)
  const chosen =
    versions.find((v) => v.version_type === 'release') ||
    versions.find((v) => v.version_type === 'beta') ||
    versions[0];

  const primaryFile =
    (chosen.files || []).find((f) => f.primary) || (chosen.files && chosen.files[0]);
  if (!primaryFile || !primaryFile.url || !primaryFile.filename) {
    throw classifyHttpStatus('Modrinth', name || idOrSlug, 404, 'La versión no contiene archivo principal descargable.');
  }

  // Strict provider isolation: Modrinth resolver must only return Modrinth CDN or test localhost URLs
  const parsedDl = assertSafeDownloadUrl(primaryFile.url, allowLocalhostForTests);
  if (
    !allowLocalhostForTests &&
    parsedDl.hostname !== 'cdn.modrinth.com' &&
    !parsedDl.hostname.endsWith('.modrinth.com')
  ) {
    throw new Error('[Modrinth] URL de descarga inesperada fuera de cdn.modrinth.com: ' + parsedDl.hostname);
  }

  return {
    provider: 'modrinth',
    providerLabel: 'Modrinth',
    projectId: chosen.project_id || idOrSlug,
    versionId: chosen.id,
    version: chosen.version_number,
    fileName: path.basename(primaryFile.filename),
    downloadUrl: primaryFile.url,
    sizeBytes: Number(primaryFile.size || 0),
    sha1: primaryFile.hashes && primaryFile.hashes.sha1 ? String(primaryFile.hashes.sha1).toLowerCase() : null,
    sha512: primaryFile.hashes && primaryFile.hashes.sha512 ? String(primaryFile.hashes.sha512).toLowerCase() : null,
    minecraftVersion,
    loader: isResourcePack ? 'Minecraft' : loader,
    projectType,
  };
}

/**
 * Official Modrinth API v2 live search filtered by Minecraft 1.21.1 + NeoForge.
 */
async function searchModrinthAddons({
  query = '',
  minecraftVersion = '1.21.1',
  loader = 'NeoForge',
  projectType = 'mod',
  limit = 12,
  apiBaseUrl = MODRINTH_API_BASE,
  allowLocalhostForTests = false,
}) {
  const facets = [
    ['versions:' + minecraftVersion],
    ['project_type:' + (projectType === 'resourcepack' ? 'resourcepack' : 'mod')],
  ];
  if (projectType !== 'resourcepack') {
    facets.push(['categories:' + String(loader || 'neoforge').toLowerCase()]);
  }

  const params = new URLSearchParams();
  if (query) params.set('query', String(query).trim());
  params.set('facets', JSON.stringify(facets));
  params.set('limit', String(Math.max(1, Math.min(25, Number(limit) || 12))));

  const url = apiBaseUrl.replace(/\\/+$/, '') + '/search?' + params.toString();
  const data = await requestJson({
    url,
    provider: 'Modrinth',
    fileName: query || 'búsqueda',
    allowLocalhostForTests,
  });

  return (data.hits || []).map((hit) => ({
    id: 'mr-' + hit.project_id,
    name: hit.title,
    description: hit.description || '',
    imageUrl: hit.icon_url || '',
    author: hit.author || 'Modrinth',
    version: hit.latest_version || '1.21.1',
    edition: 'java',
    minecraftVersion,
    loader,
    minLoaderVersion: '21.1.0',
    side: hit.client_side === 'required' && hit.server_side === 'unsupported' ? 'client' : 'both',
    category: 'Calidad de vida',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 0,
    fileName: (hit.slug || hit.project_id) + (projectType === 'resourcepack' ? '.zip' : '.jar'),
    provider: 'modrinth',
    projectType: hit.project_type === 'resourcepack' ? 'resourcepack' : 'mod',
    modrinthProjectId: hit.project_id,
    modrinthSlug: hit.slug,
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/' + (hit.project_type || 'mod') + '/' + hit.slug,
  }));
}

/**
 * Official CurseForge API v1 resolver:
 * Uses GET /v1/mods/{modId}/files/{fileId}/download-url with x-api-key (or secure backend proxy).
 * NEVER invents or guesses edge.forgecdn.net paths, and NEVER embeds private keys.
 */
async function resolveCurseForgeAddon({
  modId,
  fileId,
  name,
  minecraftVersion = '1.21.1',
  apiKey = process.env.CURSEFORGE_API_KEY || '',
  proxyBaseUrl = process.env.YUYELIGHT_CURSEFORGE_PROXY_URL || '',
  apiBaseUrl = CURSEFORGE_API_BASE,
  allowLocalhostForTests = false,
}) {
  const cleanModId = Number(modId);
  if (!Number.isInteger(cleanModId) || cleanModId <= 0) {
    throw classifyHttpStatus('CurseForge', name || 'mod', 400, 'Falta curseForgeProjectId (modId numérico).');
  }

  // Preferred secure path for distributed desktop builds: call backend proxy that holds CURSEFORGE_API_KEY on server
  if (proxyBaseUrl && !apiKey) {
    const params = new URLSearchParams();
    params.set('modId', String(cleanModId));
    if (fileId) params.set('fileId', String(fileId));
    params.set('mc', minecraftVersion);
    const proxyUrl = proxyBaseUrl.replace(/\\/+$/, '') + '/api/addons/curseforge/resolve?' + params.toString();
    const res = await requestJson({
      url: proxyUrl,
      provider: 'CurseForge',
      fileName: name || 'mod-' + cleanModId,
      allowLocalhostForTests,
    });
    if (!res || !res.downloadUrl) {
      throw classifyHttpStatus('CurseForge', name || 'mod-' + cleanModId, 404, 'El proxy no devolvió URL oficial.');
    }
    return { ...res, provider: 'curseforge', providerLabel: 'CurseForge' };
  }

  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw classifyHttpStatus(
      'CurseForge',
      name || 'mod-' + cleanModId,
      401,
      'Configura CURSEFORGE_API_KEY en el servidor proxy o entorno local (nunca incrustada en el .exe).'
    );
  }

  const headers = { 'x-api-key': cleanKey };
  let targetFile = null;
  let targetFileId = Number(fileId) || 0;

  if (targetFileId > 0) {
    const fileMetaRes = await requestJson({
      url: apiBaseUrl.replace(/\\/+$/, '') + '/v1/mods/' + cleanModId + '/files/' + targetFileId,
      provider: 'CurseForge',
      fileName: name || 'mod-' + cleanModId,
      headers,
      allowLocalhostForTests,
    });
    targetFile = fileMetaRes && fileMetaRes.data ? fileMetaRes.data : null;
  } else {
    const params = new URLSearchParams();
    params.set('gameVersion', minecraftVersion);
    params.set('modLoaderType', String(CURSEFORGE_LOADER_NEOFORGE));
    params.set('pageSize', '20');
    const filesRes = await requestJson({
      url: apiBaseUrl.replace(/\\/+$/, '') + '/v1/mods/' + cleanModId + '/files?' + params.toString(),
      provider: 'CurseForge',
      fileName: name || 'mod-' + cleanModId,
      headers,
      allowLocalhostForTests,
    });
    const list = (filesRes && filesRes.data) || [];
    if (list.length === 0) {
      throw classifyHttpStatus(
        'CurseForge',
        name || 'mod-' + cleanModId,
        404,
        'No hay archivos compatibles con Minecraft ' + minecraftVersion + ' + NeoForge en CurseForge.'
      );
    }
    // Prefer releaseType 1 (Release), then 2 (Beta), newest first
    targetFile =
      list.find((f) => f.releaseType === 1) ||
      list.find((f) => f.releaseType === 2) ||
      list[0];
    targetFileId = targetFile.id;
  }

  // Official CurseForge endpoint: GET /v1/mods/{modId}/files/{fileId}/download-url
  const dlRes = await requestJson({
    url:
      apiBaseUrl.replace(/\\/+$/, '') +
      '/v1/mods/' +
      cleanModId +
      '/files/' +
      targetFileId +
      '/download-url',
    provider: 'CurseForge',
    fileName: (targetFile && targetFile.fileName) || name || 'mod-' + cleanModId,
    headers,
    allowLocalhostForTests,
  });

  const downloadUrl = dlRes && typeof dlRes.data === 'string' ? dlRes.data.trim() : '';
  if (!downloadUrl) {
    throw classifyHttpStatus(
      'CurseForge',
      (targetFile && targetFile.fileName) || name || 'mod-' + cleanModId,
      403,
      'El autor deshabilitó la distribución mediante API externa en CurseForge (download-url devolvió null).'
    );
  }

  const parsedDl = assertSafeDownloadUrl(downloadUrl, allowLocalhostForTests);
  if (
    !allowLocalhostForTests &&
    !parsedDl.hostname.endsWith('forgecdn.net') &&
    !parsedDl.hostname.endsWith('curseforge.com')
  ) {
    throw new Error('[CurseForge] URL fuera del dominio oficial de CurseForge: ' + parsedDl.hostname);
  }

  const sha1Hash =
    targetFile && Array.isArray(targetFile.hashes)
      ? (targetFile.hashes.find((h) => h.algo === 1) || {}).value || null
      : null;

  return {
    provider: 'curseforge',
    providerLabel: 'CurseForge',
    modId: cleanModId,
    fileId: targetFileId,
    version: (targetFile && targetFile.displayName) || String(targetFileId),
    fileName: path.basename((targetFile && targetFile.fileName) || path.basename(parsedDl.pathname)),
    downloadUrl,
    sizeBytes: Number((targetFile && targetFile.fileLength) || 0),
    sha1: sha1Hash ? String(sha1Hash).toLowerCase() : null,
    sha512: null,
    minecraftVersion,
    loader: 'NeoForge',
    projectType: 'mod',
  };
}

/**
 * Official CurseForge API v1 search filtered by Minecraft 1.21.1 + NeoForge (modLoaderType=6).
 */
async function searchCurseForgeAddons({
  query = '',
  minecraftVersion = '1.21.1',
  limit = 12,
  apiKey = process.env.CURSEFORGE_API_KEY || '',
  proxyBaseUrl = process.env.YUYELIGHT_CURSEFORGE_PROXY_URL || '',
  apiBaseUrl = CURSEFORGE_API_BASE,
  allowLocalhostForTests = false,
}) {
  if (proxyBaseUrl && !apiKey) {
    const params = new URLSearchParams();
    params.set('q', String(query || '').trim());
    params.set('mc', minecraftVersion);
    const proxyUrl = proxyBaseUrl.replace(/\\/+$/, '') + '/api/addons/curseforge/search?' + params.toString();
    const res = await requestJson({
      url: proxyUrl,
      provider: 'CurseForge',
      fileName: query || 'búsqueda',
      allowLocalhostForTests,
    });
    return Array.isArray(res && res.items) ? res.items : [];
  }

  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw classifyHttpStatus(
      'CurseForge',
      query || 'búsqueda',
      401,
      'Falta CURSEFORGE_API_KEY autorizada para buscar en CurseForge.'
    );
  }

  const params = new URLSearchParams();
  params.set('gameId', String(CURSEFORGE_GAME_ID_MINECRAFT));
  params.set('gameVersion', minecraftVersion);
  params.set('modLoaderType', String(CURSEFORGE_LOADER_NEOFORGE));
  params.set('searchFilter', String(query || '').trim());
  params.set('pageSize', String(Math.max(1, Math.min(25, Number(limit) || 12))));

  const data = await requestJson({
    url: apiBaseUrl.replace(/\\/+$/, '') + '/v1/mods/search?' + params.toString(),
    provider: 'CurseForge',
    fileName: query || 'búsqueda',
    headers: { 'x-api-key': cleanKey },
    allowLocalhostForTests,
  });

  return ((data && data.data) || []).map((mod) => ({
    id: 'cf-' + mod.id,
    name: mod.name,
    description: mod.summary || '',
    imageUrl: (mod.logo && mod.logo.thumbnailUrl) || '',
    author: (mod.authors && mod.authors[0] && mod.authors[0].name) || 'CurseForge',
    version: '1.21.1 · NeoForge',
    edition: 'java',
    minecraftVersion,
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'both',
    category: 'Calidad de vida',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 0,
    fileName: (mod.slug || 'mod-' + mod.id) + '.jar',
    provider: 'curseforge',
    projectType: 'mod',
    curseForgeProjectId: mod.id,
    sourceName: 'CurseForge',
    sourceUrl: (mod.links && mod.links.websiteUrl) || 'https://www.curseforge.com/minecraft/mc-mods/' + mod.slug,
  }));
}

/**
 * Resolves any addon through its declared provider's official API.
 * Strictly separates Modrinth and CurseForge (never cross-contaminates links).
 */
async function resolveAddonDownload(addon, options = {}) {
  const provider = String(addon.provider || (addon.sourceName || '').toLowerCase()).trim().toLowerCase();
  if (provider === 'modrinth') {
    return resolveModrinthAddon({
      projectId: addon.modrinthProjectId,
      slug: addon.modrinthSlug,
      name: addon.name,
      minecraftVersion: options.minecraftVersion || addon.minecraftVersion || '1.21.1',
      loader: options.loader || addon.loader || 'NeoForge',
      projectType: addon.projectType || (String(addon.fileName || '').toLowerCase().endsWith('.zip') ? 'resourcepack' : 'mod'),
      apiBaseUrl: options.modrinthApiBaseUrl || MODRINTH_API_BASE,
      allowLocalhostForTests: Boolean(options.allowLocalhostForTests),
    });
  }
  if (provider === 'curseforge') {
    return resolveCurseForgeAddon({
      modId: addon.curseForgeProjectId,
      fileId: addon.curseForgeFileId,
      name: addon.name,
      minecraftVersion: options.minecraftVersion || addon.minecraftVersion || '1.21.1',
      apiKey: options.curseForgeApiKey,
      proxyBaseUrl: options.curseForgeProxyUrl,
      apiBaseUrl: options.curseForgeApiBaseUrl || CURSEFORGE_API_BASE,
      allowLocalhostForTests: Boolean(options.allowLocalhostForTests),
    });
  }
  throw classifyHttpStatus('Proveedor desconocido', addon.name || addon.fileName, 400, 'Proveedor no soportado: ' + provider);
}

/**
 * Single attempt download to deterministic .part file with HTTP Range resume,
 * redirect handling, cancellation via AbortSignal, and rich HTTP error diagnostics.
 */
function downloadOnceWithResume({
  url,
  partPath,
  provider = 'HTTPS',
  fileName,
  signal,
  onProgress,
  allowLocalhostForTests = false,
  redirects = 0,
}) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) {
      return reject(new Error('[' + provider + '] Demasiadas redirecciones descargando ' + fileName));
    }
    let parsed;
    try {
      parsed = assertSafeDownloadUrl(url, allowLocalhostForTests);
    } catch (err) {
      return reject(err);
    }

    ensureDir(path.dirname(partPath));
    const existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const headers = { 'User-Agent': USER_AGENT };
    if (existingBytes > 0) {
      headers.Range = 'bytes=' + existingBytes + '-';
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(url, { headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        return resolve(
          downloadOnceWithResume({
            url: nextUrl,
            partPath,
            provider,
            fileName,
            signal,
            onProgress,
            allowLocalhostForTests,
            redirects: redirects + 1,
          })
        );
      }

      // If .part was stale/larger than remote file (HTTP 416), clean .part and retry cleanly
      if (res.statusCode === 416 && existingBytes > 0) {
        res.resume();
        try { fs.unlinkSync(partPath); } catch {}
        return resolve(
          downloadOnceWithResume({
            url,
            partPath,
            provider,
            fileName,
            signal,
            onProgress,
            allowLocalhostForTests,
            redirects: redirects + 1,
          })
        );
      }

      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        const httpErr = classifyHttpStatus(provider, fileName, res.statusCode);
        if (res.headers['retry-after']) {
          httpErr.retryAfterSec = Number(res.headers['retry-after']) || 2;
        }
        return reject(httpErr);
      }

      const isResumed = res.statusCode === 206 && existingBytes > 0;
      const startOffset = isResumed ? existingBytes : 0;
      const contentLen = Number(res.headers['content-length'] || 0);
      const totalBytes = contentLen > 0 ? startOffset + contentLen : 0;
      let transferred = startOffset;
      let settled = false;

      const out = fs.createWriteStream(partPath, { flags: isResumed ? 'a' : 'w' });
      const cleanupListener = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        req.destroy();
        out.destroy();
        const cancelErr = new Error('[' + provider + '] Descarga cancelada por el usuario (' + fileName + ').');
        cancelErr.cancelled = true;
        reject(cancelErr);
      };

      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }

      res.on('data', (chunk) => {
        transferred += chunk.length;
        if (onProgress) {
          const percent = totalBytes > 0 ? Math.min(100, Math.round((transferred / totalBytes) * 100)) : 0;
          onProgress({ transferred, total: totalBytes, percent, resumed: isResumed });
        }
      });

      res.on('error', (err) => {
        if (settled) return;
        settled = true;
        cleanupListener();
        out.destroy();
        reject(new Error('[' + provider + '] Conexión interrumpida descargando ' + fileName + ': ' + err.message));
      });

      res.pipe(out);

      out.on('finish', () => {
        if (settled) return;
        settled = true;
        cleanupListener();
        out.close(() => resolve({ bytes: transferred, resumed: isResumed }));
      });

      out.on('error', (err) => {
        if (settled) return;
        settled = true;
        cleanupListener();
        reject(err);
      });
    });

    req.setTimeout(45000, () => {
      req.destroy(new Error('[' + provider + '] Tiempo de espera agotado descargando ' + fileName));
    });
    req.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Safe atomic file downloader:
 * - Deterministic .part temporary file inside destPath directory
 * - HTTP Range resume on interrupted transfers
 * - Size + SHA-1 + SHA-512 verification BEFORE atomic rename
 * - Limited retries (never retries 400/401/403/404; honors Retry-After on 429)
 * - Never installs incomplete or corrupted files
 */
async function downloadFileSafe({
  url,
  destPath,
  expected = {},
  provider = 'HTTPS',
  fileName,
  signal,
  onProgress,
  retries = 3,
  allowLocalhostForTests = false,
}) {
  const label = fileName || path.basename(destPath);
  const existing = verifyFileIntegrity(destPath, expected);
  if (existing.ok) {
    return { skipped: true, resumed: false, bytes: existing.actualSize };
  }

  ensureDir(path.dirname(destPath));
  const partPath = destPath + '.part';
  let lastErr = null;
  let resumedAny = false;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const dl = await downloadOnceWithResume({
        url,
        partPath,
        provider,
        fileName: label,
        signal,
        onProgress,
        allowLocalhostForTests,
      });
      if (dl.resumed) resumedAny = true;

      const check = verifyFileIntegrity(partPath, expected);
      if (!check.ok) {
        // Delete corrupted/mismatched .part so we NEVER install an incomplete file
        try { fs.unlinkSync(partPath); } catch {}
        const intErr = new Error(
          '[' +
            provider +
            ' | INTEGRIDAD] Falló la verificación (' +
            check.reason +
            ') para ' +
            label +
            (check.expectedSize ? ' (recibido ' + check.actualSize + 'B, esperado ' + check.expectedSize + 'B)' : '')
        );
        intErr.retryable = true;
        throw intErr;
      }

      // Atomic move into final destination ONLY after size + SHA-1/SHA-512 checks pass
      fs.renameSync(partPath, destPath);
      return { skipped: false, resumed: resumedAny, bytes: check.actualSize };
    } catch (err) {
      lastErr = err;
      if (err && err.cancelled) {
        // Keep .part so user can resume interrupted download later
        throw err;
      }
      if (err && err.statusCode && !err.retryable) {
        // Deterministic HTTP 400/401/403/404: do not waste retries, clean empty .part
        try {
          if (fs.existsSync(partPath) && fs.statSync(partPath).size === 0) fs.unlinkSync(partPath);
        } catch {}
        throw err;
      }
      if (attempt < retries) {
        const delayMs = err && err.retryAfterSec ? err.retryAfterSec * 1000 : 500 * attempt;
        await new Promise((r) => setTimeout(r, Math.min(delayMs, 5000)));
      }
    }
  }

  throw lastErr;
}

module.exports = {
  USER_AGENT,
  MODRINTH_API_BASE,
  CURSEFORGE_API_BASE,
  computeFileHash,
  verifyFileIntegrity,
  classifyHttpStatus,
  assertSafeDownloadUrl,
  resolveModrinthAddon,
  searchModrinthAddons,
  resolveCurseForgeAddon,
  searchCurseForgeAddons,
  resolveAddonDownload,
  downloadFileSafe,
  safeJoinInside,
};
`;
}
