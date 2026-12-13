import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileArchive,
  FolderDown,
  Package,
  Play,
  Terminal,
} from 'lucide-react';
import type {
  AddonEntry,
  DownloadProgressState,
  ServerConfig,
  TargetOS,
} from '../types/launcher';
import type { ColonyNewsPost } from '../data/colonyNews';
import { formatBytes } from '../lib/addonStore';
import {
  buildAndDownloadCurseForgePack,
  downloadInstallerScriptOnly,
} from '../lib/packBuilder';

const HERO_IMAGE_SRC = '/src/assets/images/hero_minecraft_world_1797178320425.jpg';

interface LauncherHomeProps {
  config: ServerConfig;
  addons: AddonEntry[];
  news: ColonyNewsPost[];
  targetOs: TargetOS;
  onTargetOsChange: (os: TargetOS) => void;
  onDownloadDesktopLauncher: () => void;
  onStartDownloadPack: () => void;
  progress: DownloadProgressState;
  onOpenModpack: () => void;
  onOpenNewsPost: (postId?: string) => void;
}

function StarMark({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0.5L9.7 6.3L15.5 8L9.7 9.7L8 15.5L6.3 9.7L0.5 8L6.3 6.3L8 0.5Z" />
    </svg>
  );
}

export function LauncherHome({
  config,
  addons,
  news,
  targetOs,
  onTargetOsChange,
  onDownloadDesktopLauncher,
  onStartDownloadPack,
  progress,
  onOpenModpack,
  onOpenNewsPost,
}: LauncherHomeProps) {
  const [copiedIp, setCopiedIp] = useState(false);
  const [bannerError, setBannerError] = useState(false);
  const [showDownloadOptions, setShowDownloadOptions] = useState(false);
  const [exportingCf, setExportingCf] = useState(false);

  const selectedAddons = useMemo(
    () => addons.filter((a) => a.required || a.enabled),
    [addons]
  );

  const totalSelectedBytes = useMemo(
    () => selectedAddons.reduce((sum, a) => sum + a.sizeBytes, 0),
    [selectedAddons]
  );

  const hasCurseForgeMods = useMemo(
    () => selectedAddons.some((a) => a.curseForgeProjectId && a.curseForgeFileId),
    [selectedAddons]
  );

  const fullAddress = `${config.serverIp}:${config.serverPort || '25565'}`;
  const bannerSrc = config.customBannerDataUrl || HERO_IMAGE_SRC;

  const handleCopyIp = async () => {
    try {
      await navigator.clipboard.writeText(fullAddress);
      setCopiedIp(true);
      window.setTimeout(() => setCopiedIp(false), 2000);
    } catch {
      setCopiedIp(false);
    }
  };

  const handleDownloadCurseForgeZip = async () => {
    if (exportingCf) return;
    setExportingCf(true);
    try {
      await buildAndDownloadCurseForgePack(config, selectedAddons);
    } finally {
      setExportingCf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Editorial Top Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-[11px] font-medium tracking-[0.18em] text-[#C8B899]">
            <span className="h-px w-6 bg-[#E5C57F]/60" aria-hidden="true" />
            <span>Tu próxima historia empieza aquí</span>
          </div>
          <h1 className="font-editorial text-3xl sm:text-4xl lg:text-[42px] leading-[1.08] font-semibold tracking-tight text-[#FAF6EE] [text-wrap:balance]">
            Un hogar.
            <span className="block italic font-medium text-[#E5C57F]">
              Un nuevo mundo.
            </span>
          </h1>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#9D90B2] font-mono tabular-nums sm:pb-1">
          <span>Temporada</span>
          <span className="text-[#E5C57F] font-semibold">01</span>
          <span aria-hidden="true" className="text-white/25">
            ·
          </span>
          <span>2026</span>
        </div>
      </header>

      {/* Main Framed Twilight Showcase Card */}
      <section className="overflow-hidden rounded-2xl border border-[#E5C57F]/18 bg-[#171222]">
        {/* Hero Illustration Frame */}
        <div className="relative min-h-[330px] sm:min-h-[370px] flex flex-col justify-between p-6 sm:p-9 lg:p-11">
          {!bannerError ? (
            <img
              src={bannerSrc}
              alt={`Paisaje del valle de ${config.serverName}`}
              referrerPolicy="no-referrer"
              onError={() => setBannerError(true)}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#2B1D44] via-[#1B132B] to-[#110C1A]" />
          )}

          {/* Twilight Plum & Gold Atmospheric Grading Scrims */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[#1B122B]/45 mix-blend-multiply"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#130E1D]/95 via-[#171126]/72 to-[#171126]/20"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#171222] via-transparent to-[#130E1D]/30"
          />

          {/* Top Left Kicker + Serif Server Title */}
          <div className="relative z-10 max-w-lg space-y-5 my-auto">
            <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.16em] text-[#E5C57F]">
              <StarMark className="h-3 w-3 shrink-0" />
              <span>Modpack de la comunidad</span>
            </div>

            <h2 className="font-editorial text-4xl sm:text-5xl lg:text-[56px] leading-[0.98] font-semibold text-[#FAF6EE] [text-wrap:balance]">
              Yuyelight
            </h2>

            <p className="text-sm sm:text-[15px] text-[#DED6E8] leading-relaxed max-w-md">
              Levanta tu hogar. Da forma a tu colonia.
              <br />
              Escribe la historia junto a los tuyos.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs font-mono tabular-nums text-[#E5C57F]/95">
              <StarMark className="h-3 w-3 shrink-0 text-[#E5C57F]" />
              <span>
                {config.edition === 'java' ? 'Minecraft' : 'Bedrock'} {config.minecraftVersion}
              </span>
              <span aria-hidden="true" className="text-white/30">
                |
              </span>
              <span className="text-[#ECE5F3]">
                {config.loader} {config.loaderVersion}
              </span>
            </div>
          </div>

          {/* Bottom-Right Subtle Valley Signature */}
          <div className="relative z-10 flex items-center justify-end gap-3 pt-4 text-[11px] tracking-[0.16em] text-[#D7CBE8]/85">
            <span className="font-mono font-semibold text-[#E5C57F]">01</span>
            <span className="h-px w-6 bg-[#E5C57F]/45" aria-hidden="true" />
            <span>Valle de Yuyelight</span>
          </div>
        </div>

        {/* Integrated Launch Action Dock */}
        <div className="border-t border-white/[0.08] bg-[#140F1E]/95 px-6 sm:px-8 py-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            {/* Left: Prepared Instance Summary */}
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E5C57F]/35 bg-[#1E172D] text-[#E5C57F] shrink-0">
                <StarMark className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] tracking-[0.12em] text-[#9D90B2]">
                  Instancia preparada
                </div>
                <div className="font-editorial text-base sm:text-lg font-semibold text-[#FAF6EE] truncate">
                  {config.serverName}-{config.packVersion}
                </div>
              </div>
            </div>

            {/* Center: Iconic Champagne Gold JUGAR Button */}
            <div className="flex flex-wrap items-center gap-2.5 lg:justify-center">
              <button
                type="button"
                onClick={onDownloadDesktopLauncher}
                disabled={progress.active || selectedAddons.length === 0}
                className="gold-cta inline-flex items-center justify-center gap-3 rounded-xl px-10 sm:px-14 py-3.5 text-sm font-bold tracking-[0.14em] text-[#171122] transition-all active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C57F]"
              >
                <span>{progress.active ? 'PREPARANDO...' : 'JUGAR'}</span>
                <Play className="h-3.5 w-3.5 fill-current shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setShowDownloadOptions((prev) => !prev)}
                aria-expanded={showDownloadOptions}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#1D172B] hover:border-[#E5C57F]/35 hover:text-[#FAF6EE] px-3.5 py-3.5 text-xs font-medium text-[#C8BED8] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Más opciones</span>
                {showDownloadOptions ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {/* Right: Clean Unboxed Runtime Specs */}
            <div className="flex flex-wrap items-center lg:justify-end gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#B8AEC8]">
              <button
                type="button"
                onClick={onOpenModpack}
                className="hover:text-[#E5C57F] transition-colors cursor-pointer whitespace-nowrap"
              >
                Java 21
              </button>
              <span aria-hidden="true" className="text-white/25">
                |
              </span>
              <button
                type="button"
                onClick={onOpenModpack}
                className="text-[#E5C57F] hover:text-[#F5DFA7] transition-colors cursor-pointer whitespace-nowrap"
              >
                {selectedAddons.length} mods
              </button>
              <span aria-hidden="true" className="text-white/25">
                |
              </span>
              <span>{formatBytes(totalSelectedBytes)}</span>
            </div>
          </div>

          {/* Expandable Direct Download & OS Options Drawer */}
          {showDownloadOptions && (
            <div className="mt-5 border-t border-white/[0.07] pt-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadInstallerScriptOnly(config, selectedAddons, 'windows')}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E5C57F]/35 bg-[#E5C57F]/10 hover:bg-[#E5C57F]/20 px-3.5 py-2 text-xs font-medium text-[#F2D898] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>Lanzador rápido Windows (.bat)</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadInstallerScriptOnly(config, selectedAddons, 'unix')}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#1B1528] hover:border-white/25 px-3.5 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FolderDown className="h-3.5 w-3.5 text-[#9D90B2]" />
                  <span>Mac / Linux (.sh)</span>
                </button>
                <button
                  type="button"
                  onClick={onStartDownloadPack}
                  disabled={progress.active || selectedAddons.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#1B1528] hover:border-white/25 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FileArchive className="h-3.5 w-3.5 text-[#9D90B2]" />
                  <span>Paquete scripts (.zip)</span>
                </button>
                {config.edition === 'java' && hasCurseForgeMods && (
                  <button
                    type="button"
                    onClick={handleDownloadCurseForgeZip}
                    disabled={exportingCf}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#1B1528] hover:border-white/25 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-[#E5DFEE] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Package className="h-3.5 w-3.5 text-[#E5C57F]" />
                    <span>
                      {exportingCf
                        ? 'Exportando CurseForge...'
                        : 'Pack CurseForge / Prism (.zip)'}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0F0C16] p-1 self-start lg:self-auto">
                {(
                  [
                    { id: 'universal', label: 'ZIP Universal' },
                    { id: 'windows', label: 'Windows' },
                    { id: 'macos', label: 'macOS' },
                    { id: 'linux', label: 'Linux' },
                  ] as { id: TargetOS; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onTargetOsChange(item.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      targetOs === item.id
                        ? 'bg-[#261E38] text-[#F5F0E6]'
                        : 'text-[#8F83A4] hover:text-[#F5F0E6]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Live Packaging Progress / Ready Feedback */}
          {(progress.active || progress.lastCompletedArchive || progress.error) && (
            <div className="mt-5 rounded-xl border border-[#E5C57F]/20 bg-[#100C18] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <span className="font-medium text-[#FAF6EE]">
                    {progress.error ? 'Error al preparar el lanzador' : progress.stage}
                  </span>
                  <span className="mx-2 text-white/25">·</span>
                  <span className="font-mono text-[#A699BC] truncate">
                    {progress.error ?? progress.currentFile}
                  </span>
                </div>
                <span className="font-mono font-semibold tabular-nums text-[#E5C57F] shrink-0">
                  {progress.percent}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={`h-full transition-all duration-200 ${
                    progress.error ? 'bg-red-400' : 'bg-[#E5C57F]'
                  }`}
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              {!progress.active && progress.lastCompletedArchive && !progress.error && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-0.5 text-xs text-[#B8AEC8]">
                  {progress.lastCompletedArchive.startsWith('Yuyelight-Launcher-Desktop-') ? (
                    <span>
                      Descomprime{' '}
                      <span className="font-mono text-[#FAF6EE]">
                        {progress.lastCompletedArchive}
                      </span>{' '}
                      y haz doble clic en{' '}
                      <span className="font-mono text-[#E5C57F]">
                        Iniciar-Yuyelight-Launcher.bat
                      </span>{' '}
                      (instala los {selectedAddons.length} mods + {config.loader}{' '}
                      {config.loaderVersion} y lanza Minecraft directo a{' '}
                      <span className="font-mono text-[#FAF6EE]">{config.serverIp}</span>) o abre{' '}
                      <span className="font-mono text-[#E5C57F]">Crear-Instalador-EXE.bat</span>{' '}
                      para generar el <span className="font-mono text-[#FAF6EE]">.exe</span>.
                    </span>
                  ) : (
                    <span>
                      Descomprime{' '}
                      <span className="font-mono text-[#FAF6EE]">
                        {progress.lastCompletedArchive}
                      </span>{' '}
                      y abre el script <span className="font-mono text-[#E5C57F]">.bat</span> o{' '}
                      <span className="font-mono text-[#E5C57F]">.sh</span> para instalar{' '}
                      {config.loader} {config.loaderVersion}, los {selectedAddons.length} mods y
                      lanzar Minecraft con{' '}
                      <span className="font-mono text-[#FAF6EE]">{config.serverIp}</span> ya
                      guardado.
                    </span>
                  )}
                  <div className="flex items-center gap-3 shrink-0">
                    {progress.downloadUrl && (
                      <a
                        href={progress.downloadUrl}
                        download={progress.lastCompletedArchive}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5C57F]/45 bg-[#E5C57F]/15 hover:bg-[#E5C57F]/25 px-3 py-1.5 text-[#F6E1AC] font-medium whitespace-nowrap transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Descargar ZIP</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadInstallerScriptOnly(config, selectedAddons, 'windows')}
                      className="inline-flex items-center gap-1.5 text-[#E5C57F] hover:text-[#F8E4B3] font-medium whitespace-nowrap cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Solo .bat</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Bottom 2-Column Info Cards (Matching Reference Architecture) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Conecta con la colonia */}
        <section className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#161121] p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="text-[11px] font-medium tracking-[0.15em] text-[#C8B899]">
              Conecta con la colonia
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="text-[11px] tracking-[0.08em] text-[#8A7F9B]">
                  Dirección del servidor
                </div>
                <div className="font-mono text-sm sm:text-base font-semibold text-[#FAF6EE] truncate">
                  {fullAddress}
                </div>
              </div>

              <button
                type="button"
                onClick={handleCopyIp}
                aria-label="Copiar dirección del servidor"
                title="Copiar dirección del servidor"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5C57F]/25 bg-[#1F182E] text-[#E5C57F] hover:bg-[#2A213E] transition-colors cursor-pointer shrink-0"
              >
                {copiedIp ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="border-t border-white/[0.07] pt-4 flex flex-wrap items-center justify-between gap-3 text-[11px] tracking-[0.08em] text-[#9D90B2]">
            <span>
              {copiedIp
                ? 'Dirección copiada al portapapeles'
                : `Mundo compartido · ${config.recommendedRamGb} GB RAM`}
            </span>
            <span className="font-mono tabular-nums text-[#C8BED8]">
              Puerto {config.serverPort || '25565'}
            </span>
          </div>
        </section>

        {/* Right: Diario de la colonia / Noticias del reino */}
        <section className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#161121] p-6 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-medium tracking-[0.15em] text-[#C8B899]">
                Diario de la colonia
              </div>
              <h3 className="font-editorial text-xl font-semibold text-[#FAF6EE]">
                Noticias del reino
              </h3>
            </div>

            <button
              type="button"
              onClick={() => onOpenNewsPost()}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-[0.12em] text-[#E5C57F] hover:text-[#F6E1AC] transition-colors cursor-pointer whitespace-nowrap shrink-0 pt-1"
            >
              <span>Ver todas</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="divide-y divide-white/[0.06]">
            {news.slice(0, 3).map((post) => (
              <button
                key={post.id}
                type="button"
                onClick={() => onOpenNewsPost(post.id)}
                className="group flex w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:text-white cursor-pointer"
              >
                <div className="flex items-baseline gap-4 min-w-0">
                  <span className="font-mono text-[11px] tabular-nums text-[#8A7F9B] shrink-0 w-12">
                    {post.dateLabel}
                  </span>
                  <span className="text-sm text-[#DDD5E8] group-hover:text-[#FAF6EE] truncate">
                    {post.title}
                  </span>
                </div>
                <ArrowUpRight className="h-4 w-4 text-[#8A7F9B] group-hover:text-[#E5C57F] shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-white/[0.06] pt-5 pb-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] tracking-[0.14em] text-[#7F7394]">
        <span>Una colonia crece con cada aventurero</span>
        <div className="flex items-center gap-2 text-[#E5C57F]/50" aria-hidden="true">
          <StarMark className="h-2.5 w-2.5" />
          <StarMark className="h-2 w-2 opacity-60" />
          <StarMark className="h-2.5 w-2.5" />
        </div>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          <span>Launcher v{config.launcherVersion || '1.2.0'}</span>
          <span aria-hidden="true" className="text-white/20">
            ·
          </span>
          <span>Modpack v{config.packVersion}</span>
          <span aria-hidden="true" className="text-white/20">
            ·
          </span>
          <span className="text-[#C8B899]">Yuyelight Community</span>
        </div>
      </footer>
    </div>
  );
}
