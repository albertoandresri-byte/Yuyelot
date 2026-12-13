export type MinecraftEdition = 'java' | 'bedrock';

export type ModLoader =
  | 'Fabric'
  | 'Forge'
  | 'NeoForge'
  | 'Quilt'
  | 'Vanilla'
  | 'Bedrock Addons';

export type AddonCategory =
  | 'addon'
  | 'mod'
  | 'resourcepack'
  | 'shader'
  | 'config';

export type ModSide = 'both' | 'client' | 'server';

export type AddonDomainCategory =
  | 'Construcción'
  | 'Decoración'
  | 'Agricultura'
  | 'Animales'
  | 'Exploración'
  | 'Mapas'
  | 'Física'
  | 'Rendimiento'
  | 'Interfaz'
  | 'MineColonies'
  | 'Calidad de vida';

export type UpdateChannel = 'stable' | 'beta';

export type TargetOS = 'windows' | 'macos' | 'linux' | 'universal';

export type AddonSourceType = 'uploaded' | 'url' | 'sample';

export interface AddonEntry {
  id: string;
  name: string;
  fileName: string;
  category: AddonCategory;
  version: string;
  sizeBytes: number;
  required: boolean;
  enabled: boolean;
  description: string;
  sourceType: AddonSourceType;
  downloadUrl?: string;
  sha1?: string;
  sha512?: string;
  side?: ModSide;
  isDependency?: boolean;
  dependencies?: string[];
  domainCategory?: AddonDomainCategory;
  curseForgeProjectId?: number;
  curseForgeFileId?: number;
  author?: string;
  webSiteUrl?: string;
  addedAt: string;
}

export type AddonProvider = 'modrinth' | 'curseforge';
export type AddonProjectType = 'mod' | 'resourcepack';

export interface OptionalAddonEntry {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  author: string;
  version: string;
  edition: MinecraftEdition;
  minecraftVersion: string;
  loader: ModLoader;
  minLoaderVersion: string;
  side: ModSide;
  category: AddonDomainCategory;
  dependencies: string[];
  incompatibleWith?: string[];
  sizeBytes: number;
  fileName: string;
  provider: AddonProvider;
  projectType?: AddonProjectType;
  modrinthProjectId?: string;
  modrinthSlug?: string;
  curseForgeProjectId?: number;
  curseForgeFileId?: number;
  sourceName: string;
  sourceUrl: string;
  downloadUrl?: string;
  sha1?: string;
  sha512?: string;
}

export interface AddonCompatibilityResult {
  compatible: boolean;
  reasons: string[];
  missingDependencies: string[];
}

export interface UpdateHistoryEntry {
  id: string;
  date: string;
  scope: 'launcher' | 'modpack';
  fromVersion: string;
  toVersion: string;
  channel: UpdateChannel;
  status: 'installed' | 'rolled-back' | 'failed' | 'checked';
  summary: string;
}

export interface ServerConfig {
  serverName: string;
  tagline: string;
  serverIp: string;
  serverPort: string;
  edition: MinecraftEdition;
  minecraftVersion: string;
  loader: ModLoader;
  loaderVersion: string;
  recommendedRamGb: number;
  discordUrl: string;
  launcherVersion: string;
  packVersion: string;
  updateChannel: UpdateChannel;
  autoUpdateEnabled: boolean;
  githubOwner?: string;
  githubRepo?: string;
  modpackManifestUrl?: string;
  authMode: 'microsoft' | 'offline';
  autoConnectServer: boolean;
  customBannerDataUrl?: string;
}

export interface DownloadProgressState {
  active: boolean;
  stage: string;
  currentFile: string;
  percent: number;
  completedFiles: number;
  totalFiles: number;
  error?: string;
  lastCompletedArchive?: string;
  downloadUrl?: string;
}
