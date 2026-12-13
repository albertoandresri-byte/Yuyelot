import { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ImagePlus,
  MonitorDown,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type {
  AddonEntry,
  MinecraftEdition,
  ModLoader,
  ServerConfig,
  UpdateChannel,
  UpdateHistoryEntry,
} from '../types/launcher';
import {
  generateUnixInstallerSh,
  generateWindowsInstallerBat,
} from '../lib/packBuilder';

interface ServerSettingsProps {
  config: ServerConfig;
  addons: AddonEntry[];
  updateHistory: UpdateHistoryEntry[];
  onRecordUpdateHistory: (entry: Omit<UpdateHistoryEntry, 'id' | 'date'>) => void;
  onChangeConfig: (patch: Partial<ServerConfig>) => void;
  onImportFullConfig: (config: ServerConfig) => void;
  onResetDefaults: () => void;
  onDownloadDesktopLauncher?: () => void;
}

const JAVA_LOADERS: ModLoader[] = ['NeoForge', 'Fabric', 'Forge', 'Quilt', 'Vanilla'];

type LauncherThemeId = 'yuyelight' | 'emerald' | 'nether' | 'glacial';

const THEME_PRESETS: Array<{
  id: LauncherThemeId;
  name: string;
  subtitle: string;
  swatch: string;
}> = [
  {
    id: 'yuyelight',
    name: 'Yuyelight',
    subtitle: 'Crepúsculo violeta y oro',
    swatch: 'linear-gradient(135deg,#161121 45%,#e5c57f 100%)',
  },
  {
    id: 'emerald',
    name: 'Bosque Esmeralda',
    subtitle: 'Musgo nocturno y jade',
    swatch: 'linear-gradient(135deg,#10211a 45%,#5eead4 100%)',
  },
  {
    id: 'nether',
    name: 'Forja Nether',
    subtitle: 'Obsidiana y brasas ámbar',
    swatch: 'linear-gradient(135deg,#241211 45%,#fb923c 100%)',
  },
  {
    id: 'glacial',
    name: 'Hielo Glacial',
    subtitle: 'Noche ártica y cristal',
    swatch: 'linear-gradient(135deg,#101d2e 45%,#7dd3fc 100%)',
  },
];

export function ServerSettings({
  config,
  addons,
  updateHistory,
  onRecordUpdateHistory,
  onChangeConfig,
  onImportFullConfig,
  onResetDefaults,
  onDownloadDesktopLauncher,
}: ServerSettingsProps) {
  const [scriptTab, setScriptTab] = useState<'windows' | 'unix'>('windows');
  const [copiedScript, setCopiedScript] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [lastUpdateCheckAt, setLastUpdateCheckAt] = useState<string | null>(null);
  const [activeTheme, setActiveTheme] = useState<LauncherThemeId>(() => {
    try {
      const saved = window.localStorage.getItem('yuyelight_theme') as LauncherThemeId | null;
      return saved && THEME_PRESETS.some((t) => t.id === saved) ? saved : 'yuyelight';
    } catch {
      return 'yuyelight';
    }
  });
  const [updateCheckStatus, setUpdateCheckStatus] = useState<string>(
    `Yuyelight v${config.launcherVersion || '1.2.2'} configurado con albertoandresri-byte/yuyelot (canal stable) y modpack-manifest.json oficial.`
  );
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const handleSelectTheme = (themeId: LauncherThemeId) => {
    setActiveTheme(themeId);
    if (themeId === 'yuyelight') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', themeId);
    }
    try {
      window.localStorage.setItem('yuyelight_theme', themeId);
    } catch {
      // ignore storage quota errors
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    const now = new Date().toISOString();
    setLastUpdateCheckAt(now);
    const owner = (config.githubOwner || 'albertoandresri-byte').trim();
    const repo = (config.githubRepo || 'yuyelot').trim();
    const channel: UpdateChannel = config.updateChannel === 'beta' ? 'beta' : 'stable';
    const currentVer = config.launcherVersion || '1.2.0';

    if (!owner || !repo) {
      setUpdateCheckStatus(
        `Yuyelight v${currentVer} listo. Falta configurar YUYELIGHT_GH_OWNER y YUYELIGHT_GH_REPO para consultar ${channel === 'beta' ? 'beta.yml' : 'latest.yml'} en GitHub Releases.`
      );
      setCheckingUpdates(false);
      return;
    }

    try {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases${channel === 'beta' ? '' : '/latest'}`;
      const res = await fetch(apiUrl, { headers: { Accept: 'application/vnd.github+json' } });
      if (res.status === 404) {
        setUpdateCheckStatus(
          `Yuyelight está actualizado (v${currentVer} · canal ${channel}). Todavía no hay releases publicadas en ${owner}/${repo}.`
        );
        onRecordUpdateHistory({
          scope: 'launcher',
          fromVersion: currentVer,
          toVersion: currentVer,
          channel,
          status: 'checked',
          summary: `Repositorio ${owner}/${repo} verificado (0 releases publicadas todavía).`,
        });
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} consultando GitHub Releases`);
      }
      const data = await res.json();
      const release = Array.isArray(data)
        ? data.find((r: { prerelease?: boolean }) => (channel === 'beta' ? true : !r.prerelease))
        : data;
      const remoteVer = String(release?.tag_name || '').replace(/^v/i, '');
      if (!remoteVer || remoteVer === currentVer) {
        setUpdateCheckStatus(`Yuyelight está actualizado (v${currentVer} · canal ${channel}).`);
        onRecordUpdateHistory({
          scope: 'launcher',
          fromVersion: currentVer,
          toVersion: currentVer,
          channel,
          status: 'checked',
          summary: 'Sin versiones más recientes en GitHub Releases.',
        });
      } else {
        setUpdateCheckStatus(
          `Nueva versión detectada en GitHub Releases: v${remoteVer} (${channel}). Descárgala desde el launcher de escritorio NSIS con verificación SHA-512.`
        );
        onRecordUpdateHistory({
          scope: 'launcher',
          fromVersion: currentVer,
          toVersion: remoteVer,
          channel,
          status: 'checked',
          summary: `Versión v${remoteVer} disponible en ${owner}/${repo}.`,
        });
      }
    } catch (err) {
      setUpdateCheckStatus(
        err instanceof Error
          ? `No se pudo comprobar GitHub Releases: ${err.message}`
          : 'No se pudo comprobar GitHub Releases.'
      );
    } finally {
      setCheckingUpdates(false);
    }
  };

  const activeAddons = addons.filter((a) => a.required || a.enabled);
  const scriptPreview =
    scriptTab === 'windows'
      ? generateWindowsInstallerBat(config, activeAddons)
      : generateUnixInstallerSh(config, activeAddons);

  const handleEditionSwitch = (edition: MinecraftEdition) => {
    if (edition === 'bedrock') {
      onChangeConfig({
        edition: 'bedrock',
        loader: 'Bedrock Addons',
        loaderVersion: '',
        serverPort: config.serverPort === '25565' ? '19132' : config.serverPort,
      });
    } else {
      onChangeConfig({
        edition: 'java',
        loader: config.loader === 'Bedrock Addons' ? 'NeoForge' : config.loader,
        serverPort: config.serverPort === '19132' ? '25565' : config.serverPort,
      });
    }
  };

  const handleBannerUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChangeConfig({ customBannerDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'yuyelight-launcher-config.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ServerConfig;
      if (!parsed.serverName || !parsed.serverIp) {
        setImportMessage('El archivo JSON no contiene los datos del servidor.');
        return;
      }
      onImportFullConfig(parsed);
      setImportMessage('Configuración importada correctamente.');
      window.setTimeout(() => setImportMessage(null), 3500);
    } catch {
      setImportMessage('No se pudo leer el archivo JSON.');
    }
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(scriptPreview);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 2000);
    } catch {
      setCopiedScript(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-[11px] font-medium tracking-[0.18em] text-[#C8B899]">
            <span className="h-px w-6 bg-[#E5C57F]/60" aria-hidden="true" />
            <span>Preferencias e instancia</span>
          </div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#FAF6EE]">
            Ajustes del <span className="italic font-medium text-[#E5C57F]">lanzador</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onDownloadDesktopLauncher && (
            <button
              type="button"
              onClick={onDownloadDesktopLauncher}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5C57F]/40 bg-[#E5C57F]/12 hover:bg-[#E5C57F]/20 px-3.5 py-2 text-xs font-medium text-[#F2D898] transition-colors cursor-pointer whitespace-nowrap"
            >
              <MonitorDown className="h-3.5 w-3.5" />
              <span>Descargar Launcher .EXE</span>
            </button>
          )}
          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#161121] hover:border-white/25 px-3.5 py-2 text-xs font-medium text-[#A699BC] hover:text-[#FAF6EE] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restablecer Yuyelight</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Server & Memory Settings */}
        <section className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#161121] p-6 sm:p-7 space-y-6">
          {/* Theme Switcher (v1.2.2) */}
          <div className="space-y-3 border-b border-white/[0.07] pb-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-[#FAF6EE]">Tema visual del lanzador</h2>
                <p className="text-xs text-[#9D90B2]">
                  Cambia la paleta de colores al instante y guárdala entre reinicios.
                </p>
              </div>
              <span className="font-mono text-xs text-[#E5C57F]">
                {THEME_PRESETS.find((t) => t.id === activeTheme)?.name}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {THEME_PRESETS.map((theme) => {
                const selected = activeTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => handleSelectTheme(theme.id)}
                    className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#E5C57F] bg-[#231B33]'
                        : 'border-white/[0.08] bg-[#0F0C16] hover:border-[#E5C57F]/40'
                    }`}
                  >
                    <span
                      className="h-7 w-7 rounded-lg border border-white/20 shrink-0"
                      style={{ background: theme.swatch }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#FAF6EE]">{theme.name}</div>
                      <div className="text-[11px] text-[#9D90B2] truncate">{theme.subtitle}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* RAM Allocation Slider */}
          <div className="space-y-3 border-b border-white/[0.07] pb-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-[#FAF6EE]">Memoria RAM asignada</h2>
                <p className="text-xs text-[#9D90B2]">
                  Recomendado 4 GB o 6 GB para Yuyelight con 26 mods verificados.
                </p>
              </div>
              <span className="font-mono text-lg font-semibold tabular-nums text-[#E5C57F]">
                {config.recommendedRamGb} GB
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={16}
              step={1}
              value={config.recommendedRamGb}
              onChange={(e) =>
                onChangeConfig({ recommendedRamGb: Number(e.target.value) })
              }
              aria-label="Memoria RAM asignada en GB"
              className="w-full accent-[#E5C57F] cursor-pointer"
            />
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#7F7394]">
              <span>2 GB</span>
              <span>4 GB</span>
              <span>8 GB</span>
              <span>12 GB</span>
              <span>16 GB</span>
            </div>
          </div>

          {/* Desktop Launcher Auth & Auto-Connect */}
          <div className="space-y-4 border-b border-white/[0.07] pb-6">
            <div className="space-y-2">
              <span className="text-xs font-medium text-[#A699BC]">
                Autenticación del lanzador (.EXE)
              </span>
              <div className="rounded-xl border border-[#E5C57F]/50 bg-[#E5C57F]/10 px-4 py-3 text-[#FAF6EE]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">Cuenta Microsoft (Oficial)</span>
                  <span className="font-mono text-[11px] text-[#E5C57F]">Requerida</span>
                </div>
                <div className="text-xs text-[#9D90B2] mt-1">
                  El servidor público{' '}
                  <span className="font-mono text-[#E5C57F]">
                    {config.serverIp}:{config.serverPort || '25565'}
                  </span>{' '}
                  requiere cuenta oficial de Minecraft Java. El modo offline está desactivado y los
                  tokens se cifran con Electron safeStorage.
                </div>
              </div>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#0F0C16] px-4 py-3 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoConnectServer !== false}
                onChange={(e) => onChangeConfig({ autoConnectServer: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#161121] accent-[#E5C57F] cursor-pointer"
              />
              <div className="space-y-0.5">
                <div className="text-sm font-medium text-[#FAF6EE]">
                  Entrar automáticamente al servidor al lanzar Minecraft
                </div>
                <div className="text-xs text-[#9D90B2]">
                  Conecta directamente a{' '}
                  <span className="font-mono text-[#E5C57F]">
                    {config.serverIp}:{config.serverPort || '25565'}
                  </span>{' '}
                  sin pasar por la pantalla de multijugador.
                </div>
              </div>
            </label>
          </div>

          {/* Auto-Updater & Independent Modpack Versioning (1.2.0) */}
          <div className="space-y-4 border-b border-white/[0.07] pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#FAF6EE]">
                  Actualizaciones automáticas de Yuyelight
                </h2>
                <p className="text-xs font-mono text-[#E5C57F] mt-0.5">
                  Launcher v{config.launcherVersion || '1.2.0'} · Modpack Homestead Colonies v
                  {config.packVersion}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCheckUpdates()}
                disabled={checkingUpdates}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5C57F]/35 bg-[#1F182E] hover:bg-[#2A213E] disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-[#E5C57F] transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
                <span>{checkingUpdates ? 'Comprobando...' : 'Buscar actualizaciones'}</span>
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0F0C16] p-3.5 space-y-2 text-xs">
              <p className="text-[#DDD5E8]">{updateCheckStatus}</p>
              <p className="font-mono text-[11px] text-[#8A7F9B]">
                Última comprobación:{' '}
                {lastUpdateCheckAt
                  ? new Date(lastUpdateCheckAt).toLocaleString('es-ES')
                  : 'Pendiente'}
                {' · '}Distribución principal: NSIS por usuario (SHA-512) · Alternativa: Portable x64
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="text-xs text-[#A699BC]">Canal de actualización</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['stable', 'beta'] as UpdateChannel[]).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => onChangeConfig({ updateChannel: ch })}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                        (config.updateChannel || 'stable') === ch
                          ? 'border-[#E5C57F]/50 bg-[#E5C57F]/12 text-[#E5C57F]'
                          : 'border-white/10 bg-[#0F0C16] text-[#9D90B2] hover:text-[#FAF6EE]'
                      }`}
                    >
                      {ch === 'stable' ? 'Estable (latest.yml)' : 'Beta (beta.yml)'}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0F0C16] px-3.5 py-2.5 cursor-pointer self-end">
                <input
                  type="checkbox"
                  checked={config.autoUpdateEnabled !== false}
                  onChange={(e) => onChangeConfig({ autoUpdateEnabled: e.target.checked })}
                  className="h-4 w-4 rounded border-white/20 bg-[#161121] accent-[#E5C57F] cursor-pointer"
                />
                <span className="text-xs text-[#FAF6EE]">
                  Comprobar actualizaciones automáticamente al iniciar
                </span>
              </label>

              <label className="space-y-1.5">
                <span className="text-xs text-[#A699BC]">
                  Propietario GitHub (YUYELIGHT_GH_OWNER)
                </span>
                <input
                  type="text"
                  value={config.githubOwner || ''}
                  onChange={(e) => onChangeConfig({ githubOwner: e.target.value })}
                  placeholder="Sin configurar (opcional)"
                  className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2 text-xs font-mono text-[#FAF6EE] placeholder-[#6E6382] focus:border-[#E5C57F] focus:outline-none"
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-xs text-[#A699BC]">
                  Repositorio GitHub (YUYELIGHT_GH_REPO)
                </span>
                <input
                  type="text"
                  value={config.githubRepo || ''}
                  onChange={(e) => onChangeConfig({ githubRepo: e.target.value })}
                  placeholder="Sin configurar (opcional)"
                  className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2 text-xs font-mono text-[#FAF6EE] placeholder-[#6E6382] focus:border-[#E5C57F] focus:outline-none"
                />
              </label>

              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-xs text-[#A699BC]">
                  URL HTTPS del manifiesto del modpack (YUYELIGHT_MODPACK_MANIFEST_URL)
                </span>
                <input
                  type="url"
                  value={config.modpackManifestUrl || ''}
                  onChange={(e) => onChangeConfig({ modpackManifestUrl: e.target.value })}
                  placeholder="https://raw.githubusercontent.com/albertoandresri-byte/Yuyelot/main/modpack-manifest.json"
                  className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2 text-xs font-mono text-[#FAF6EE] placeholder-[#6E6382] focus:border-[#E5C57F] focus:outline-none"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#C8B899]">
                Historial de actualizaciones
              </div>
              {updateHistory.length === 0 ? (
                <p className="text-xs text-[#7F7394]">
                  Sin actualizaciones registradas todavía.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-[#0F0C16] px-3.5">
                  {updateHistory.slice(0, 5).map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-[#E5C57F]">
                          {item.scope === 'launcher' ? 'Launcher' : 'Modpack'} {item.fromVersion} →{' '}
                          {item.toVersion}
                        </span>
                        <span className="mx-2 text-white/25">·</span>
                        <span className="text-[#CFC6DE]">{item.summary}</span>
                      </div>
                      <span className="font-mono text-[#8A7F9B] shrink-0">
                        {new Date(item.date).toLocaleDateString('es-ES')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Edition Switch */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-[#A699BC]">Edición de Minecraft</span>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleEditionSwitch('java')}
                className={`rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
                  config.edition === 'java'
                    ? 'border-[#E5C57F]/50 bg-[#E5C57F]/10 text-[#FAF6EE]'
                    : 'border-white/10 bg-[#0F0C16] text-[#9D90B2] hover:text-[#FAF6EE]'
                }`}
              >
                <div className="text-sm font-semibold">Java Edition</div>
                <div className="text-xs text-[#9D90B2] mt-0.5">
                  NeoForge, Fabric, Forge y mods .jar
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleEditionSwitch('bedrock')}
                className={`rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
                  config.edition === 'bedrock'
                    ? 'border-[#E5C57F]/50 bg-[#E5C57F]/10 text-[#FAF6EE]'
                    : 'border-white/10 bg-[#0F0C16] text-[#9D90B2] hover:text-[#FAF6EE]'
                }`}
              >
                <div className="text-sm font-semibold">Bedrock Edition</div>
                <div className="text-xs text-[#9D90B2] mt-0.5">
                  Addons .mcaddon y .mcpack
                </div>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5">
              <span className="text-xs text-[#A699BC]">Nombre de la instancia</span>
              <input
                type="text"
                value={config.serverName}
                onChange={(e) => onChangeConfig({ serverName: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#A699BC]">Versión del pack</span>
              <input
                type="text"
                value={config.packVersion}
                onChange={(e) => onChangeConfig({ packVersion: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm font-mono text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#A699BC]">Dirección IP del servidor</span>
              <input
                type="text"
                value={config.serverIp}
                onChange={(e) => onChangeConfig({ serverIp: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm font-mono text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#A699BC]">Puerto</span>
              <input
                type="text"
                value={config.serverPort}
                onChange={(e) => onChangeConfig({ serverPort: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm font-mono text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#A699BC]">Versión de Minecraft</span>
              <input
                type="text"
                value={config.minecraftVersion}
                onChange={(e) => onChangeConfig({ minecraftVersion: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm font-mono text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
              />
            </label>

            {config.edition === 'java' && (
              <label className="space-y-1.5">
                <span className="text-xs text-[#A699BC]">Cargador (Loader)</span>
                <select
                  value={config.loader}
                  onChange={(e) => onChangeConfig({ loader: e.target.value as ModLoader })}
                  className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
                >
                  {JAVA_LOADERS.map((loader) => (
                    <option key={loader} value={loader}>
                      {loader}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {config.edition === 'java' && (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-xs text-[#A699BC]">Versión exacta del Loader</span>
                <input
                  type="text"
                  value={config.loaderVersion}
                  onChange={(e) => onChangeConfig({ loaderVersion: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#0F0C16] px-3.5 py-2.5 text-sm font-mono text-[#FAF6EE] focus:border-[#E5C57F] focus:outline-none"
                />
              </label>
            )}
          </div>

          {/* Custom Banner & JSON Backup */}
          <div className="border-t border-white/[0.08] pt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={bannerInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleBannerUpload(f);
                }}
              />
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0F0C16] hover:border-[#E5C57F]/40 px-3.5 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[#E5C57F]" />
                <span>Cambiar portada</span>
              </button>
              {config.customBannerDataUrl && (
                <button
                  type="button"
                  onClick={() => onChangeConfig({ customBannerDataUrl: undefined })}
                  className="text-xs text-[#9D90B2] hover:text-[#FAF6EE] underline underline-offset-4 cursor-pointer"
                >
                  Restaurar portada
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportJson(f);
                }}
              />
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0F0C16] hover:border-white/25 px-3 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#9D90B2]" />
                <span>Exportar JSON</span>
              </button>
              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0F0C16] hover:border-white/25 px-3 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-[#9D90B2]" />
                <span>Importar JSON</span>
              </button>
            </div>
          </div>
          {importMessage && <p className="text-xs text-[#E5C57F]">{importMessage}</p>}
        </section>

        {/* Right: Live Auto-Launcher Script Preview */}
        <section className="xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[#161121] overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-sm font-semibold text-[#FAF6EE]">
                Script del lanzador automático
              </h2>
              <p className="text-xs text-[#9D90B2]">
                Instala {config.loader} {config.loaderVersion}, descarga mods y abre Minecraft
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyScript}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0F0C16] hover:border-[#E5C57F]/40 px-3 py-1.5 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedScript ? (
                <Check className="h-3.5 w-3.5 text-[#E5C57F]" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[#9D90B2]" />
              )}
              <span>{copiedScript ? 'Copiado' : 'Copiar'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1 px-5 pt-3 pb-2 bg-[#110D1A] border-b border-white/[0.06]">
            <button
              type="button"
              onClick={() => setScriptTab('windows')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                scriptTab === 'windows'
                  ? 'bg-[#251D37] text-[#FAF6EE]'
                  : 'text-[#8F83A4] hover:text-[#FAF6EE]'
              }`}
            >
              Windows (.bat)
            </button>
            <button
              type="button"
              onClick={() => setScriptTab('unix')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                scriptTab === 'unix'
                  ? 'bg-[#251D37] text-[#FAF6EE]'
                  : 'text-[#8F83A4] hover:text-[#FAF6EE]'
              }`}
            >
              Mac / Linux (.sh)
            </button>
          </div>

          <pre className="p-5 bg-[#0C0913] text-[11px] leading-relaxed font-mono text-[#CFC6DE] overflow-x-auto max-h-[540px] overflow-y-auto">
            <code>{scriptPreview}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
