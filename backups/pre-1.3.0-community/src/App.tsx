/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { Home, Layers, Newspaper, Puzzle, Settings } from 'lucide-react';
import type {
  AddonEntry,
  DownloadProgressState,
  OptionalAddonEntry,
  ServerConfig,
  TargetOS,
  UpdateHistoryEntry,
} from './types/launcher';
import {
  clearAllAddonBlobs,
  DEFAULT_SERVER_CONFIG,
  deleteAddonBlob,
  loadAddonsList,
  loadInstalledOptionalAddonIds,
  loadServerConfig,
  loadUpdateHistory,
  saveAddonsList,
  saveInstalledOptionalAddonIds,
  saveServerConfig,
  saveUpdateHistory,
} from './lib/addonStore';
import { buildAndDownloadServerPack } from './lib/packBuilder';
import { buildAndDownloadDesktopLauncherZip } from './lib/electronDesktopBuilder';
import { INITIAL_COLONY_NEWS, type ColonyNewsPost } from './data/colonyNews';
import { LauncherHome } from './components/LauncherHome';
import { AddonManager } from './components/AddonManager';
import { OptionalAddonsView } from './components/OptionalAddonsView';
import { NewsView } from './components/NewsView';
import { ServerSettings } from './components/ServerSettings';

type ActiveTab = 'inicio' | 'modpack' | 'addons' | 'novedades' | 'ajustes';

const NEWS_STORAGE_KEY = 'yuyelight_colony_news_v3';

const INITIAL_PROGRESS: DownloadProgressState = {
  active: false,
  stage: '',
  currentFile: '',
  percent: 0,
  completedFiles: 0,
  totalFiles: 0,
};

function loadNews(): ColonyNewsPost[] {
  try {
    const raw = localStorage.getItem(NEWS_STORAGE_KEY);
    if (!raw) return INITIAL_COLONY_NEWS;
    const parsed = JSON.parse(raw) as ColonyNewsPost[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : INITIAL_COLONY_NEWS;
  } catch {
    return INITIAL_COLONY_NEWS;
  }
}

function YuyelightMonogram() {
  return (
    <div
      className="relative flex h-11 w-11 items-center justify-center select-none"
      aria-label="Yuyelight Launcher"
    >
      <span className="font-editorial text-[28px] font-bold leading-none text-[#E5C57F]">
        Y
      </span>
      <svg
        viewBox="0 0 16 16"
        fill="currentColor"
        aria-hidden="true"
        className="absolute right-0.5 top-1 h-3 w-3 text-[#F3DFAD]"
      >
        <path d="M8 0.5L9.7 6.3L15.5 8L9.7 9.7L8 15.5L6.3 9.7L0.5 8L6.3 6.3L8 0.5Z" />
      </svg>
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('inicio');
  const [config, setConfig] = useState<ServerConfig>(() => loadServerConfig());
  const [addons, setAddons] = useState<AddonEntry[]>(() => loadAddonsList());
  const [installedOptionalAddonIds, setInstalledOptionalAddonIds] = useState<string[]>(() =>
    loadInstalledOptionalAddonIds()
  );
  const [updateHistory, setUpdateHistory] = useState<UpdateHistoryEntry[]>(() =>
    loadUpdateHistory()
  );
  const [news, setNews] = useState<ColonyNewsPost[]>(() => loadNews());
  const [selectedNewsId, setSelectedNewsId] = useState<string>(
    () => loadNews()[0]?.id ?? 'yuyelight-v120-updater'
  );
  const [targetOs, setTargetOs] = useState<TargetOS>('universal');
  const [progress, setProgress] = useState<DownloadProgressState>(INITIAL_PROGRESS);

  useEffect(() => {
    saveServerConfig(config);
  }, [config]);

  useEffect(() => {
    saveAddonsList(addons);
  }, [addons]);

  useEffect(() => {
    saveInstalledOptionalAddonIds(installedOptionalAddonIds);
  }, [installedOptionalAddonIds]);

  useEffect(() => {
    saveUpdateHistory(updateHistory);
  }, [updateHistory]);

  useEffect(() => {
    localStorage.setItem(NEWS_STORAGE_KEY, JSON.stringify(news));
  }, [news]);

  const selectedAddons = useMemo(
    () => addons.filter((a) => a.required || a.enabled),
    [addons]
  );

  const handleToggleOptionalAddon = (addon: OptionalAddonEntry) => {
    setInstalledOptionalAddonIds((prev) =>
      prev.includes(addon.id) ? prev.filter((id) => id !== addon.id) : [...prev, addon.id]
    );
  };

  const handleRecordUpdateHistory = (entry: Omit<UpdateHistoryEntry, 'id' | 'date'>) => {
    const fullEntry: UpdateHistoryEntry = {
      id: `upd-${Date.now()}`,
      date: new Date().toISOString(),
      ...entry,
    };
    setUpdateHistory((prev) => [fullEntry, ...prev].slice(0, 30));
  };

  const handleAddEntries = (newEntries: AddonEntry[]) => {
    setAddons((prev) => [...newEntries, ...prev]);
  };

  const handleUpdateEntry = (id: string, patch: Partial<AddonEntry>) => {
    setAddons((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveEntry = (id: string) => {
    const target = addons.find((a) => a.id === id);
    if (target?.sourceType === 'uploaded') {
      void deleteAddonBlob(id);
    }
    setAddons((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearSamples = () => {
    setAddons((prev) => prev.filter((item) => item.sourceType !== 'sample'));
  };

  const handleClearAll = () => {
    void clearAllAddonBlobs();
    setAddons([]);
  };

  const handleDownloadDesktopLauncher = async () => {
    if (progress.active || selectedAddons.length === 0) return;

    setProgress({
      active: true,
      stage: 'Preparando Yuyelight Launcher de Escritorio (.EXE)',
      currentFile: 'electron/main.cjs',
      percent: 6,
      completedFiles: 0,
      totalFiles: selectedAddons.length,
    });

    try {
      const { archiveName, downloadUrl } = await buildAndDownloadDesktopLauncherZip(
        config,
        selectedAddons,
        news,
        (update) => {
          setProgress({
            active: update.percent < 100,
            stage: update.stage,
            currentFile: update.currentFile,
            percent: update.percent,
            completedFiles: update.completedFiles,
            totalFiles: update.totalFiles,
          });
        }
      );

      setProgress({
        active: false,
        stage: 'Launcher de escritorio (.EXE) listo y descargado',
        currentFile: archiveName,
        percent: 100,
        completedFiles: selectedAddons.length,
        totalFiles: selectedAddons.length,
        lastCompletedArchive: archiveName,
        downloadUrl,
      });
    } catch (err) {
      setProgress({
        active: false,
        stage: 'Error al generar el lanzador de escritorio',
        currentFile: '',
        percent: 0,
        completedFiles: 0,
        totalFiles: selectedAddons.length,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo generar el lanzador de escritorio (.EXE).',
      });
    }
  };

  const handleStartDownloadPack = async () => {
    if (progress.active || selectedAddons.length === 0) return;

    setProgress({
      active: true,
      stage: 'Preparando instancia Yuyelight',
      currentFile: 'servers.dat',
      percent: 6,
      completedFiles: 0,
      totalFiles: selectedAddons.length,
    });

    try {
      const archiveName = await buildAndDownloadServerPack(
        config,
        selectedAddons,
        targetOs,
        (update) => {
          setProgress({
            active: update.percent < 100,
            stage: update.stage,
            currentFile: update.currentFile,
            percent: update.percent,
            completedFiles: update.completedFiles,
            totalFiles: update.totalFiles,
          });
        }
      );

      setProgress({
        active: false,
        stage: 'Lanzador listo y descargado',
        currentFile: archiveName,
        percent: 100,
        completedFiles: selectedAddons.length,
        totalFiles: selectedAddons.length,
        lastCompletedArchive: archiveName,
      });
    } catch (err) {
      setProgress({
        active: false,
        stage: 'Error al empaquetar',
        currentFile: '',
        percent: 0,
        completedFiles: 0,
        totalFiles: selectedAddons.length,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo generar el lanzador del servidor.',
      });
    }
  };

  const handleOpenNewsPost = (postId?: string) => {
    if (postId) setSelectedNewsId(postId);
    setActiveTab('novedades');
  };

  const primaryNav: { id: ActiveTab; label: string; icon: typeof Home }[] = [
    { id: 'inicio', label: 'Inicio', icon: Home },
    { id: 'modpack', label: 'Modpack', icon: Layers },
    { id: 'addons', label: 'Addons', icon: Puzzle },
    { id: 'novedades', label: 'Novedades', icon: Newspaper },
  ];

  return (
    <div className="min-h-screen bg-[#0F0C16] text-[#F5F0E6] flex flex-col md:flex-row">
      {/* Slim Yuyelight Icon-First Left Rail (Desktop) */}
      <aside className="hidden md:flex md:w-[82px] md:flex-col md:fixed md:inset-y-0 border-r border-white/[0.07] bg-[#130E1C] py-5 px-2.5 items-center justify-between z-30">
        <div className="flex flex-col items-center gap-6 w-full">
          <button
            type="button"
            onClick={() => setActiveTab('inicio')}
            className="cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C57F] rounded-xl"
          >
            <YuyelightMonogram />
          </button>

          <nav aria-label="Navegación principal" className="flex flex-col items-center gap-2 w-full">
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-xl py-3 px-1 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#231B33] text-[#E5C57F]'
                      : 'text-[#8A7F9B] hover:bg-white/[0.04] hover:text-[#FAF6EE]'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  <span className="text-[10px] font-medium leading-none">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-3 w-full">
          <button
            type="button"
            onClick={() => setActiveTab('ajustes')}
            className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-xl py-3 px-1 transition-colors cursor-pointer ${
              activeTab === 'ajustes'
                ? 'bg-[#231B33] text-[#E5C57F]'
                : 'text-[#8A7F9B] hover:bg-white/[0.04] hover:text-[#FAF6EE]'
            }`}
          >
            <Settings className="h-[18px] w-[18px] shrink-0" />
            <span className="text-[10px] font-medium leading-none">Ajustes</span>
          </button>

          <span className="font-mono text-[10px] tabular-nums text-[#675C7A]">
            {config.launcherVersion || '1.2.0'}
          </span>
        </div>
      </aside>

      {/* Compact Mobile Top Navigation */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-white/[0.07] bg-[#130E1C]/95 backdrop-blur-md px-4 py-2.5">
        <button
          type="button"
          onClick={() => setActiveTab('inicio')}
          className="flex items-center gap-2 cursor-pointer shrink-0"
        >
          <span className="font-editorial text-xl font-bold text-[#E5C57F]">Yuyelight</span>
        </button>

        <nav className="flex items-center gap-1">
          {[...primaryNav, { id: 'ajustes' as ActiveTab, label: 'Ajustes', icon: Settings }].map(
            (item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-[#231B33] text-[#E5C57F]'
                      : 'text-[#9D90B2] hover:text-[#FAF6EE]'
                  }`}
                >
                  {item.label}
                </button>
              );
            }
          )}
        </nav>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 md:pl-[82px] min-w-0">
        <div className="w-full max-w-[1260px] mx-auto px-5 sm:px-8 lg:px-10 py-6 sm:py-8">
          {activeTab === 'inicio' && (
            <LauncherHome
              config={config}
              addons={addons}
              news={news}
              targetOs={targetOs}
              onTargetOsChange={setTargetOs}
              onDownloadDesktopLauncher={handleDownloadDesktopLauncher}
              onStartDownloadPack={handleStartDownloadPack}
              progress={progress}
              onOpenModpack={() => setActiveTab('modpack')}
              onOpenNewsPost={handleOpenNewsPost}
            />
          )}

          {activeTab === 'modpack' && (
            <AddonManager
              config={config}
              addons={addons}
              onAddEntries={handleAddEntries}
              onUpdateEntry={handleUpdateEntry}
              onRemoveEntry={handleRemoveEntry}
              onClearSamples={handleClearSamples}
              onClearAll={handleClearAll}
            />
          )}

          {activeTab === 'addons' && (
            <OptionalAddonsView
              config={config}
              coreMods={addons}
              installedAddonIds={installedOptionalAddonIds}
              onToggleInstall={handleToggleOptionalAddon}
            />
          )}

          {activeTab === 'novedades' && (
            <NewsView
              posts={news}
              selectedPostId={selectedNewsId}
              onSelectPost={setSelectedNewsId}
              onPublishPost={(post) => setNews((prev) => [post, ...prev])}
            />
          )}

          {activeTab === 'ajustes' && (
            <ServerSettings
              config={config}
              addons={addons}
              updateHistory={updateHistory}
              onRecordUpdateHistory={handleRecordUpdateHistory}
              onChangeConfig={(patch) => setConfig((prev) => ({ ...prev, ...patch }))}
              onImportFullConfig={(imported) =>
                setConfig({ ...DEFAULT_SERVER_CONFIG, ...imported })
              }
              onResetDefaults={() => setConfig(DEFAULT_SERVER_CONFIG)}
              onDownloadDesktopLauncher={() => {
                setActiveTab('inicio');
                void handleDownloadDesktopLauncher();
              }}
            />
          )}
        </div>
      </main>
    </div>
  );
}
