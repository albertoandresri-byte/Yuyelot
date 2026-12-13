import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const USER_AGENT = 'YuyelightLauncher/1.2.0 (https://github.com/albertoandresri-byte/Yuyelot)';
const MODRINTH_API_BASE = 'https://api.modrinth.com/v2';
const CURSEFORGE_API_BASE = 'https://api.curseforge.com';
const CURSEFORGE_GAME_ID_MINECRAFT = 432;
const CURSEFORGE_LOADER_NEOFORGE = 6;

const SLUG_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const INT_ID_RE = /^\d{1,12}$/;
const MC_VER_RE = /^\d+\.\d+(?:\.\d+)?$/;
const ALLOWED_LOADERS = new Set(['neoforge', 'minecraft']);
const ALLOWED_PROJECT_TYPES = new Set(['mod', 'resourcepack']);

function buildHttpDiagnostic(
  provider: 'Modrinth' | 'CurseForge',
  fileName: string,
  statusCode: number,
  extraDetail = ''
) {
  let probableCause = 'Error inesperado del servidor remoto.';
  switch (statusCode) {
    case 400:
      probableCause =
        'Parámetros inválidos (projectId, fileId o filtros de Minecraft 1.21.1 / NeoForge).';
      break;
    case 401:
      probableCause =
        provider === 'CurseForge'
          ? 'CurseForge requiere autenticación válida mediante x-api-key (CURSEFORGE_API_KEY en el servidor).'
          : 'El proveedor exige autenticación válida.';
      break;
    case 403:
      probableCause =
        provider === 'CurseForge'
          ? 'CurseForge denegó el acceso: falta CURSEFORGE_API_KEY autorizada en el servidor o el autor desactivó descargas externas.'
          : 'Acceso denegado por el proveedor o CDN.';
      break;
    case 404:
      probableCause =
        provider === 'Modrinth'
          ? 'Proyecto o versión compatible con Minecraft 1.21.1 + NeoForge no encontrada en Modrinth.'
          : 'Mod o fileId no encontrado en CurseForge.';
      break;
    case 429:
      probableCause = `Límite de peticiones alcanzado en ${provider} (rate limit). Reintenta en unos segundos.`;
      break;
    case 500:
    case 502:
    case 503:
    case 504:
      probableCause = `Fallo temporal o error interno del servidor de ${provider}.`;
      break;
  }

  const suffix = extraDetail ? ` Detalle: ${extraDetail}` : '';
  return {
    ok: false,
    provider,
    fileName,
    statusCode,
    probableCause,
    error: `[${provider} | HTTP ${statusCode}] ${fileName} — ${probableCause}${suffix}`,
  };
}

async function fetchProviderJson(
  url: string,
  provider: 'Modrinth' | 'CurseForge',
  fileName: string,
  headers: Record<string, string> = {}
) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      ...headers,
    },
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = '';
    try {
      const parsed = JSON.parse(text) as { description?: string; error?: string; message?: string };
      detail = parsed.description || parsed.error || parsed.message || '';
    } catch {
      // ignore non-JSON body
    }
    return { ok: false as const, status: res.status, diagnostic: buildHttpDiagnostic(provider, fileName, res.status, detail) };
  }
  try {
    return { ok: true as const, data: JSON.parse(text) };
  } catch {
    return {
      ok: false as const,
      status: 502,
      diagnostic: buildHttpDiagnostic(provider, fileName, 502, 'Respuesta JSON mal formada.'),
    };
  }
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Provider status (never leaks secrets)
  app.get('/api/addons/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const curseforgeConfigured = Boolean((process.env.CURSEFORGE_API_KEY || '').trim());
    res.json({
      ok: true,
      minecraftVersion: '1.21.1',
      loader: 'NeoForge',
      providers: {
        modrinth: {
          available: true,
          apiBase: MODRINTH_API_BASE,
          authRequired: false,
        },
        curseforge: {
          available: curseforgeConfigured,
          configured: curseforgeConfigured,
          apiBase: CURSEFORGE_API_BASE,
          authRequired: true,
          setupHint: curseforgeConfigured
            ? 'API oficial de CurseForge v1 lista en el backend.'
            : 'Define CURSEFORGE_API_KEY en los secretos del servidor (https://console.curseforge.com) para habilitar descargas oficiales de CurseForge.',
        },
      },
    });
  });

  // Modrinth v2 official resolver (filtered strictly by MC 1.21.1 + NeoForge)
  app.get('/api/addons/modrinth/resolve', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const slug = String(req.query.slug || '').trim();
    const mc = String(req.query.mc || '1.21.1').trim();
    const loader = String(req.query.loader || 'neoforge').trim().toLowerCase();
    const projectType = String(req.query.type || 'mod').trim().toLowerCase();

    if (!SLUG_RE.test(slug) || !MC_VER_RE.test(mc) || !ALLOWED_LOADERS.has(loader) || !ALLOWED_PROJECT_TYPES.has(projectType)) {
      return res.status(400).json(buildHttpDiagnostic('Modrinth', slug || 'addon', 400));
    }

    const params = new URLSearchParams();
    params.set('game_versions', JSON.stringify([mc]));
    if (projectType !== 'resourcepack') {
      params.set('loaders', JSON.stringify([loader]));
    }

    const url = `${MODRINTH_API_BASE}/project/${encodeURIComponent(slug)}/version?${params.toString()}`;
    const result = await fetchProviderJson(url, 'Modrinth', slug);
    if (!result.ok) {
      return res.status(result.status).json(result.diagnostic);
    }

    const versions = Array.isArray(result.data) ? result.data : [];
    if (versions.length === 0) {
      return res
        .status(404)
        .json(
          buildHttpDiagnostic(
            'Modrinth',
            slug,
            404,
            `No existen versiones para Minecraft ${mc}${projectType === 'resourcepack' ? '' : ` + ${loader}`}.`
          )
        );
    }

    const chosen =
      versions.find((v: { version_type?: string }) => v.version_type === 'release') ||
      versions.find((v: { version_type?: string }) => v.version_type === 'beta') ||
      versions[0];
    const primaryFile =
      (chosen.files || []).find((f: { primary?: boolean }) => f.primary) ||
      (chosen.files && chosen.files[0]);

    if (!primaryFile?.url || !primaryFile?.filename) {
      return res.status(404).json(buildHttpDiagnostic('Modrinth', slug, 404, 'Sin archivo principal.'));
    }

    return res.json({
      ok: true,
      provider: 'modrinth',
      providerLabel: 'Modrinth',
      projectId: chosen.project_id || slug,
      versionId: chosen.id,
      version: chosen.version_number,
      fileName: path.basename(primaryFile.filename),
      downloadUrl: primaryFile.url,
      sizeBytes: Number(primaryFile.size || 0),
      sha1: primaryFile.hashes?.sha1 ? String(primaryFile.hashes.sha1).toLowerCase() : null,
      sha512: primaryFile.hashes?.sha512 ? String(primaryFile.hashes.sha512).toLowerCase() : null,
      minecraftVersion: mc,
      loader: projectType === 'resourcepack' ? 'Minecraft' : 'NeoForge',
      projectType,
    });
  });

  // Modrinth v2 live search (strictly MC 1.21.1 + NeoForge)
  app.get('/api/addons/modrinth/search', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const q = String(req.query.q || '').trim().slice(0, 80);
    const mc = String(req.query.mc || '1.21.1').trim();
    const loader = String(req.query.loader || 'neoforge').trim().toLowerCase();

    if (!MC_VER_RE.test(mc) || !ALLOWED_LOADERS.has(loader)) {
      return res.status(400).json(buildHttpDiagnostic('Modrinth', q || 'búsqueda', 400));
    }

    const facets = [['versions:' + mc], ['project_type:mod'], ['categories:' + loader]];
    const params = new URLSearchParams();
    if (q) params.set('query', q);
    params.set('facets', JSON.stringify(facets));
    params.set('limit', '12');

    const result = await fetchProviderJson(
      `${MODRINTH_API_BASE}/search?${params.toString()}`,
      'Modrinth',
      q || 'búsqueda'
    );
    if (!result.ok) {
      return res.status(result.status).json(result.diagnostic);
    }

    const hits = Array.isArray(result.data?.hits) ? result.data.hits : [];
    return res.json({
      ok: true,
      provider: 'modrinth',
      items: hits.map((hit: Record<string, unknown>) => ({
        id: `mr-${hit.project_id}`,
        name: String(hit.title || ''),
        description: String(hit.description || ''),
        author: String(hit.author || 'Modrinth'),
        version: String(hit.latest_version || mc),
        modrinthProjectId: String(hit.project_id || ''),
        modrinthSlug: String(hit.slug || ''),
        sourceName: 'Modrinth',
        sourceUrl: `https://modrinth.com/mod/${String(hit.slug || '')}`,
      })),
    });
  });

  // CurseForge v1 official search (server-side x-api-key only)
  app.get('/api/addons/curseforge/search', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const q = String(req.query.q || '').trim().slice(0, 80);
    const mc = String(req.query.mc || '1.21.1').trim();

    if (!MC_VER_RE.test(mc)) {
      return res.status(400).json(buildHttpDiagnostic('CurseForge', q || 'búsqueda', 400));
    }

    const apiKey = (process.env.CURSEFORGE_API_KEY || '').trim();
    if (!apiKey) {
      return res
        .status(401)
        .json(
          buildHttpDiagnostic(
            'CurseForge',
            q || 'búsqueda',
            401,
            'Configura CURSEFORGE_API_KEY en los secretos del servidor (https://console.curseforge.com).'
          )
        );
    }

    const params = new URLSearchParams();
    params.set('gameId', String(CURSEFORGE_GAME_ID_MINECRAFT));
    params.set('gameVersion', mc);
    params.set('modLoaderType', String(CURSEFORGE_LOADER_NEOFORGE));
    if (q) params.set('searchFilter', q);
    params.set('pageSize', '12');

    const result = await fetchProviderJson(
      `${CURSEFORGE_API_BASE}/v1/mods/search?${params.toString()}`,
      'CurseForge',
      q || 'búsqueda',
      { 'x-api-key': apiKey }
    );
    if (!result.ok) {
      return res.status(result.status).json(result.diagnostic);
    }

    const mods = Array.isArray(result.data?.data) ? result.data.data : [];
    return res.json({
      ok: true,
      provider: 'curseforge',
      items: mods.map((mod: Record<string, unknown>) => ({
        id: `cf-${mod.id}`,
        name: String(mod.name || ''),
        description: String(mod.summary || ''),
        author:
          Array.isArray(mod.authors) && mod.authors[0]
            ? String((mod.authors[0] as { name?: string }).name || 'CurseForge')
            : 'CurseForge',
        curseForgeProjectId: Number(mod.id),
        sourceName: 'CurseForge',
        sourceUrl:
          (mod.links as { websiteUrl?: string } | undefined)?.websiteUrl ||
          `https://www.curseforge.com/minecraft/mc-mods/${String(mod.slug || '')}`,
      })),
    });
  });

  // CurseForge v1 official download-url resolver: GET /v1/mods/{modId}/files/{fileId}/download-url
  app.get('/api/addons/curseforge/resolve', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const modId = String(req.query.modId || '').trim();
    const fileIdParam = String(req.query.fileId || '').trim();
    const mc = String(req.query.mc || '1.21.1').trim();

    if (!INT_ID_RE.test(modId) || (fileIdParam && !INT_ID_RE.test(fileIdParam)) || !MC_VER_RE.test(mc)) {
      return res.status(400).json(buildHttpDiagnostic('CurseForge', modId || 'mod', 400));
    }

    const apiKey = (process.env.CURSEFORGE_API_KEY || '').trim();
    if (!apiKey) {
      return res
        .status(401)
        .json(
          buildHttpDiagnostic(
            'CurseForge',
            `mod-${modId}`,
            401,
            'Configura CURSEFORGE_API_KEY en los secretos del servidor (nunca en el ejecutable ni en el navegador).'
          )
        );
    }

    const headers = { 'x-api-key': apiKey };
    let targetFile: {
      id: number;
      fileName: string;
      displayName?: string;
      fileLength?: number;
      releaseType?: number;
      hashes?: { algo: number; value: string }[];
    } | null = null;
    let targetFileId = fileIdParam;

    if (targetFileId) {
      const metaRes = await fetchProviderJson(
        `${CURSEFORGE_API_BASE}/v1/mods/${modId}/files/${targetFileId}`,
        'CurseForge',
        `mod-${modId}`,
        headers
      );
      if (!metaRes.ok) {
        return res.status(metaRes.status).json(metaRes.diagnostic);
      }
      targetFile = metaRes.data?.data || null;
    } else {
      const params = new URLSearchParams();
      params.set('gameVersion', mc);
      params.set('modLoaderType', String(CURSEFORGE_LOADER_NEOFORGE));
      params.set('pageSize', '20');
      const filesRes = await fetchProviderJson(
        `${CURSEFORGE_API_BASE}/v1/mods/${modId}/files?${params.toString()}`,
        'CurseForge',
        `mod-${modId}`,
        headers
      );
      if (!filesRes.ok) {
        return res.status(filesRes.status).json(filesRes.diagnostic);
      }
      const list = Array.isArray(filesRes.data?.data) ? filesRes.data.data : [];
      if (list.length === 0) {
        return res
          .status(404)
          .json(
            buildHttpDiagnostic(
              'CurseForge',
              `mod-${modId}`,
              404,
              `Sin archivos para Minecraft ${mc} + NeoForge.`
            )
          );
      }
      targetFile =
        list.find((f: { releaseType?: number }) => f.releaseType === 1) ||
        list.find((f: { releaseType?: number }) => f.releaseType === 2) ||
        list[0];
      targetFileId = String(targetFile!.id);
    }

    const dlRes = await fetchProviderJson(
      `${CURSEFORGE_API_BASE}/v1/mods/${modId}/files/${targetFileId}/download-url`,
      'CurseForge',
      targetFile?.fileName || `mod-${modId}`,
      headers
    );
    if (!dlRes.ok) {
      return res.status(dlRes.status).json(dlRes.diagnostic);
    }

    const downloadUrl = typeof dlRes.data?.data === 'string' ? dlRes.data.data.trim() : '';
    if (!downloadUrl) {
      return res
        .status(403)
        .json(
          buildHttpDiagnostic(
            'CurseForge',
            targetFile?.fileName || `mod-${modId}`,
            403,
            'El autor desactivó la descarga directa mediante API externa (download-url devolvió null).'
          )
        );
    }

    const sha1 = targetFile?.hashes?.find((h) => h.algo === 1)?.value?.toLowerCase() || null;
    return res.json({
      ok: true,
      provider: 'curseforge',
      providerLabel: 'CurseForge',
      modId: Number(modId),
      fileId: Number(targetFileId),
      version: targetFile?.displayName || targetFileId,
      fileName: path.basename(targetFile?.fileName || `mod-${modId}.jar`),
      downloadUrl,
      sizeBytes: Number(targetFile?.fileLength || 0),
      sha1,
      sha512: null,
      minecraftVersion: mc,
      loader: 'NeoForge',
      projectType: 'mod',
    });
  });

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist', 'index.html'));
  if (isProd) {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Yuyelight server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
