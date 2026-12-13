import { useEffect, useMemo, useState } from 'react';
import { Check, Download, Loader2, Search, ShieldAlert, Trash2 } from 'lucide-react';
import type {
  AddonDomainCategory,
  AddonEntry,
  OptionalAddonEntry,
  ServerConfig,
} from '../types/launcher';
import {
  ADDON_DOMAIN_CATEGORIES,
  evaluateAddonCompatibility,
  OPTIONAL_ADDONS_CATALOG,
} from '../data/optionalAddons';
import { formatBytes } from '../lib/addonStore';

interface OptionalAddonsViewProps {
  config: ServerConfig;
  coreMods: AddonEntry[];
  installedAddonIds: string[];
  onToggleInstall: (addon: OptionalAddonEntry) => void;
}

interface ProviderStatusPayload {
  providers?: {
    modrinth?: { available: boolean };
    curseforge?: { available: boolean; configured: boolean; setupHint?: string };
  };
}

interface ResolvedAddonPayload {
  ok: boolean;
  provider?: string;
  providerLabel?: string;
  version?: string;
  fileName?: string;
  downloadUrl?: string;
  sizeBytes?: number;
  sha1?: string | null;
  sha512?: string | null;
  statusCode?: number;
  probableCause?: string;
  error?: string;
}

export function OptionalAddonsView({
  config,
  coreMods,
  installedAddonIds,
  onToggleInstall,
}: OptionalAddonsViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<AddonDomainCategory | 'Todas'>('Todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<ProviderStatusPayload | null>(null);
  const [resolvedMap, setResolvedMap] = useState<
    Record<string, { fileName: string; version: string; sizeBytes: number; sha1?: string | null }>
  >({});
  const [statusMessage, setStatusMessage] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/addons/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ProviderStatusPayload | null) => {
        if (active && data) setProviderStatus(data);
      })
      .catch(() => {
        // Fallback when running without backend proxy
      });
    return () => {
      active = false;
    };
  }, []);

  const installedSet = useMemo(() => new Set(installedAddonIds), [installedAddonIds]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return OPTIONAL_ADDONS_CATALOG.filter((addon) => {
      if (selectedCategory !== 'Todas' && addon.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        addon.name.toLowerCase().includes(q) ||
        addon.author.toLowerCase().includes(q) ||
        addon.description.toLowerCase().includes(q) ||
        addon.category.toLowerCase().includes(q) ||
        addon.sourceName.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, selectedCategory]);

  const handleAction = async (addon: OptionalAddonEntry) => {
    const isInstalled = installedSet.has(addon.id);
    if (isInstalled) {
      onToggleInstall(addon);
      setStatusMessage({
        type: 'ok',
        text: `${addon.name} desinstalado de la instancia sin afectar a los ${coreMods.length} mods oficiales.`,
      });
      return;
    }

    const compat = evaluateAddonCompatibility(addon, config, coreMods, installedAddonIds);
    if (!compat.compatible) {
      setStatusMessage({
        type: 'error',
        text: `Bloqueado antes de instalar ${addon.name}: ${compat.reasons.join(' ')}`,
      });
      return;
    }

    setResolvingId(addon.id);
    setStatusMessage(null);
    try {
      const endpoint =
        addon.provider === 'curseforge'
          ? `/api/addons/curseforge/resolve?modId=${encodeURIComponent(
              String(addon.curseForgeProjectId || '')
            )}&mc=${encodeURIComponent(config.minecraftVersion)}${
              addon.curseForgeFileId ? `&fileId=${encodeURIComponent(String(addon.curseForgeFileId))}` : ''
            }`
          : `/api/addons/modrinth/resolve?slug=${encodeURIComponent(
              addon.modrinthSlug || addon.modrinthProjectId || addon.id
            )}&mc=${encodeURIComponent(config.minecraftVersion)}&loader=${encodeURIComponent(
              addon.projectType === 'resourcepack' ? 'minecraft' : 'neoforge'
            )}&type=${encodeURIComponent(addon.projectType || 'mod')}`;

      const res = await fetch(endpoint);
      const data = (await res.json()) as ResolvedAddonPayload;
      if (!res.ok || !data.ok || !data.downloadUrl) {
        const providerLabel = addon.provider === 'curseforge' ? 'CurseForge' : 'Modrinth';
        setStatusMessage({
          type: 'error',
          text:
            data.error ||
            `[${providerLabel} | HTTP ${res.status}] ${addon.fileName} — No se pudo obtener la URL oficial de descarga.`,
        });
        return;
      }

      const verifiedAddon: OptionalAddonEntry = {
        ...addon,
        fileName: data.fileName || addon.fileName,
        version: data.version || addon.version,
        sizeBytes: data.sizeBytes || addon.sizeBytes,
        sha1: data.sha1 || addon.sha1,
        sha512: data.sha512 || addon.sha512,
        downloadUrl: data.downloadUrl,
      };

      setResolvedMap((prev) => ({
        ...prev,
        [addon.id]: {
          fileName: verifiedAddon.fileName,
          version: verifiedAddon.version,
          sizeBytes: verifiedAddon.sizeBytes,
          sha1: verifiedAddon.sha1,
        },
      }));

      onToggleInstall(verifiedAddon);
      const hashNote = verifiedAddon.sha1
        ? ` · SHA-1 ${verifiedAddon.sha1.slice(0, 10)}…`
        : '';
      setStatusMessage({
        type: 'ok',
        text: `[${data.providerLabel || addon.sourceName}] ${addon.name} verificado (${verifiedAddon.fileName}, ${formatBytes(verifiedAddon.sizeBytes)}${hashNote}) y listo para instalarse sin afectar a los ${coreMods.length} mods oficiales.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de red al consultar el proveedor.';
      setStatusMessage({
        type: 'error',
        text: `[${addon.sourceName}] ${addon.fileName} — ${msg}`,
      });
    } finally {
      setResolvingId(null);
    }
  };

  const curseforgeReady = providerStatus?.providers?.curseforge?.configured ?? false;

  return (
    <div className="space-y-6">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pt-1">
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-[11px] font-medium tracking-[0.18em] text-[#C8B899]">
            <span className="h-px w-6 bg-[#E5C57F]/60" aria-hidden="true" />
            <span>
              Catálogo oficial · Minecraft {config.minecraftVersion} · {config.loader}{' '}
              {config.loaderVersion}
            </span>
          </div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#FAF6EE]">
            Addons de <span className="italic font-medium text-[#E5C57F]">la comunidad</span>
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-[#9D90B2]">
            <span>{OPTIONAL_ADDONS_CATALOG.length} addons disponibles</span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="text-[#E5C57F]">{installedAddonIds.length} instalados</span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="text-emerald-400">Modrinth API v2 activo</span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className={curseforgeReady ? 'text-emerald-400' : 'text-[#C8B899]'}>
              {curseforgeReady
                ? 'CurseForge API v1 activo'
                : 'CurseForge API v1: requiere CURSEFORGE_API_KEY en el servidor'}
            </span>
          </div>
        </div>

        <div className="relative min-w-[260px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#75688B]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar addon, autor, proveedor..."
            aria-label="Buscar addon"
            className="w-full rounded-xl border border-white/[0.08] bg-[#161121] py-2.5 pl-9 pr-3 text-xs sm:text-sm text-[#FAF6EE] placeholder-[#75688B] focus:border-[#E5C57F] focus:outline-none"
          />
        </div>
      </header>

      {/* 11 Required Categories Filter Bar */}
      <nav
        aria-label="Categorías de addons"
        className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#161121] p-2.5"
      >
        <button
          type="button"
          onClick={() => setSelectedCategory('Todas')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            selectedCategory === 'Todas'
              ? 'bg-[#251D37] text-[#E5C57F]'
              : 'text-[#8F83A4] hover:text-[#FAF6EE]'
          }`}
        >
          Todas
        </button>
        {ADDON_DOMAIN_CATEGORIES.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => setSelectedCategory(category)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              selectedCategory === category
                ? 'bg-[#251D37] text-[#E5C57F]'
                : 'text-[#8F83A4] hover:text-[#FAF6EE]'
            }`}
          >
            {category}
          </button>
        ))}
      </nav>

      {statusMessage && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-mono ${
            statusMessage.type === 'ok'
              ? 'border-[#E5C57F]/35 bg-[#1B1528] text-[#E5C57F]'
              : 'border-red-400/35 bg-red-950/30 text-red-300'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Catalog Grid */}
      {filteredCatalog.length === 0 ? (
        <section className="rounded-2xl border border-white/[0.08] bg-[#161121] p-12 text-center space-y-2">
          <p className="font-editorial text-lg font-semibold text-[#FAF6EE]">
            Sin resultados en esta categoría
          </p>
          <p className="text-xs text-[#9D90B2]">
            Prueba limpiando la búsqueda o seleccionando otra de las 11 categorías oficiales.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCatalog.map((addon) => {
            const isInstalled = installedSet.has(addon.id);
            const isResolving = resolvingId === addon.id;
            const resolved = resolvedMap[addon.id];
            const compat = evaluateAddonCompatibility(addon, config, coreMods, installedAddonIds);
            const depsText =
              addon.dependencies.length > 0 ? addon.dependencies.join(', ') : 'Ninguna';
            const displayVersion = resolved?.version || addon.version;
            const displayFile = resolved?.fileName || addon.fileName;
            const displaySize = resolved?.sizeBytes || addon.sizeBytes;

            return (
              <article
                key={addon.id}
                className="rounded-2xl border border-white/[0.08] bg-[#161121] p-5 flex flex-col justify-between gap-4 hover:border-[#E5C57F]/25 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start gap-3.5">
                    <img
                      src={addon.imageUrl}
                      alt={addon.name}
                      className="h-12 w-12 rounded-xl border border-[#E5C57F]/25 bg-[#0F0C16] object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <h2 className="text-sm sm:text-base font-semibold text-[#FAF6EE] truncate">
                          {addon.name}
                        </h2>
                        <span
                          className={`font-mono text-[11px] shrink-0 ${
                            isInstalled
                              ? 'text-emerald-400'
                              : compat.compatible
                                ? 'text-[#8F83A4]'
                                : 'text-red-400'
                          }`}
                        >
                          {isInstalled
                            ? 'Instalado'
                            : compat.compatible
                              ? 'No instalado'
                              : 'Incompatible'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-[#E5C57F]/90 mt-0.5">
                        <span>{addon.category}</span>
                        <span className="text-white/25" aria-hidden="true">
                          ·
                        </span>
                        <span>v{displayVersion}</span>
                        <span className="text-white/25" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-[#A699BC]">{addon.author}</span>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs sm:text-[13px] text-[#CFC6DE] leading-relaxed">
                    {addon.description}
                  </p>

                  <div className="space-y-1 border-t border-white/[0.06] pt-3 text-[11px] font-mono text-[#8F83A4]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-[#C8B899]">Compatibilidad:</span>
                      <span>
                        MC {addon.minecraftVersion} · {addon.loader} {addon.minLoaderVersion}+
                      </span>
                      <span className="text-white/25" aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {addon.side === 'client' ? 'Solo cliente' : 'Cliente y servidor'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-[#C8B899]">Dependencias:</span>
                      <span>{depsText}</span>
                      <span className="text-white/25" aria-hidden="true">
                        ·
                      </span>
                      <span>{formatBytes(displaySize)}</span>
                      <span className="text-white/25" aria-hidden="true">
                        ·
                      </span>
                      <span>
                        API: {addon.provider === 'curseforge' ? 'CurseForge v1' : 'Modrinth v2'}
                      </span>
                    </div>
                  </div>

                  {!compat.compatible && (
                    <div className="flex items-start gap-2 rounded-xl border border-red-400/25 bg-red-950/25 px-3 py-2 text-[11px] text-red-300">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{compat.reasons.join(' ')}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
                  <span className="font-mono text-[10px] text-[#75688B] truncate">
                    {displayFile}
                  </span>
                  {isInstalled ? (
                    <button
                      type="button"
                      onClick={() => handleAction(addon)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0F0C16] hover:border-red-400/45 hover:text-red-300 px-3.5 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Desinstalar</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!compat.compatible || isResolving}
                      onClick={() => handleAction(addon)}
                      className="gold-cta inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-[#171122] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0"
                    >
                      {isResolving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : compat.compatible ? (
                        <Download className="h-3.5 w-3.5" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isResolving
                          ? 'Resolviendo...'
                          : compat.compatible
                            ? 'Instalar'
                            : 'Bloqueado'}
                      </span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
