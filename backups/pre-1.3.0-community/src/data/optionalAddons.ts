import type {
  AddonCompatibilityResult,
  AddonDomainCategory,
  AddonEntry,
  OptionalAddonEntry,
  ServerConfig,
} from '../types/launcher';

export const ADDON_DOMAIN_CATEGORIES: AddonDomainCategory[] = [
  'Construcción',
  'Decoración',
  'Agricultura',
  'Animales',
  'Exploración',
  'Mapas',
  'Física',
  'Rendimiento',
  'Interfaz',
  'MineColonies',
  'Calidad de vida',
];

function makeEmblemDataUri(monogram: string, subtitle: string, accent: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 140"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E1630"/><stop offset="100%" stop-color="#100C19"/></linearGradient></defs><rect width="320" height="140" fill="url(#g)"/><rect x="10" y="10" width="300" height="120" rx="10" fill="none" stroke="${accent}" stroke-opacity="0.28" stroke-width="1"/><circle cx="58" cy="70" r="28" fill="#161121" stroke="${accent}" stroke-opacity="0.55" stroke-width="1.2"/><text x="58" y="79" text-anchor="middle" font-family="Georgia,serif" font-size="24" font-weight="700" fill="${accent}">${monogram}</text><text x="104" y="64" font-family="system-ui,sans-serif" font-size="13" font-weight="600" fill="#FAF6EE">${subtitle}</text><text x="104" y="84" font-family="monospace" font-size="11" fill="#9D90B2">MC 1.21.1 · NeoForge</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Curated optional client-compatible addons for Homestead Colonies (Minecraft 1.21.1 · NeoForge 21.1.268).
 *
 * IMPORTANT:
 * - Zero manually constructed or guessed CDN URLs.
 * - Modrinth entries resolve their real version, CDN URL, size, SHA-1 and SHA-512 via Modrinth API v2:
 *   GET https://api.modrinth.com/v2/project/{id}/version?loaders=["neoforge"]&game_versions=["1.21.1"]
 * - CurseForge entries resolve strictly via CurseForge Official API v1 (with server-side x-api-key):
 *   GET https://api.curseforge.com/v1/mods/{modId}/files/{fileId}/download-url
 * - Providers are strictly isolated: never reuse CurseForge links for Modrinth or vice versa.
 */
export const OPTIONAL_ADDONS_CATALOG: OptionalAddonEntry[] = [
  {
    id: 'opt-ferritecore-nf-1211',
    name: 'FerriteCore',
    description:
      'Reduce el consumo de memoria RAM en Minecraft 1.21.1 optimizando los estados de bloque sin alterar la jugabilidad.',
    imageUrl: makeEmblemDataUri('FC', 'Rendimiento', '#E5C57F'),
    author: 'malte0811',
    version: '7.0.3-neoforge',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Rendimiento',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 121_559,
    fileName: 'ferritecore-7.0.3-neoforge.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'uXXizFIs',
    modrinthSlug: 'ferrite-core',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/ferrite-core',
  },
  {
    id: 'opt-entityculling-nf-1211',
    name: 'Entity Culling',
    description:
      'Evita renderizar entidades y bloques ocultos detrás de muros para mejorar los FPS dentro de colonias grandes.',
    imageUrl: makeEmblemDataUri('EC', 'Rendimiento', '#E5C57F'),
    author: 'tr7zw',
    version: '1.12.3',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Rendimiento',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 1_526_850,
    fileName: 'entityculling-neoforge-1.12.3-mc1.21.1.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'NNAgCjsB',
    modrinthSlug: 'entityculling',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/entityculling',
  },
  {
    id: 'opt-sodium-nf-1211',
    name: 'Sodium',
    description:
      'Motor de renderizado moderno para NeoForge 1.21.1 que multiplica los FPS y habilita Iris Shaders.',
    imageUrl: makeEmblemDataUri('SO', 'Rendimiento', '#E5C57F'),
    author: 'jellysquid3',
    version: '0.6.13+mc1.21.1',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Rendimiento',
    dependencies: [],
    incompatibleWith: ['OptiFine'],
    sizeBytes: 1_190_000,
    fileName: 'sodium-neoforge-0.6.13+mc1.21.1.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'AANobbMI',
    modrinthSlug: 'sodium',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/sodium',
  },
  {
    id: 'opt-appleskin-nf-1211',
    name: 'AppleSkin',
    description:
      'Muestra saturación, cansancio y restauración exacta de las comidas de Farmer’s Delight y Let’s Do en el HUD.',
    imageUrl: makeEmblemDataUri('AS', 'Agricultura e Interfaz', '#E5C57F'),
    author: 'squeek502',
    version: '3.0.9+mc1.21',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Agricultura',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 75_804,
    fileName: 'appleskin-neoforge-mc1.21-3.0.9.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'EsAfCjCV',
    modrinthSlug: 'appleskin',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/appleskin',
  },
  {
    id: 'opt-mousetweaks-nf-1211',
    name: 'Mouse Tweaks',
    description:
      'Mejora la gestión de inventarios y almacenes de tu colonia con arrastre rápido y rueda del ratón.',
    imageUrl: makeEmblemDataUri('MT', 'Calidad de vida', '#E5C57F'),
    author: 'YaLTeR',
    version: '2.26.1',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Calidad de vida',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 73_938,
    fileName: 'MouseTweaks-neoforge-mc1.21-2.26.1.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'aC3cM3Vq',
    modrinthSlug: 'mouse-tweaks',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/mouse-tweaks',
  },
  {
    id: 'opt-searchables-nf-1211',
    name: 'Searchables',
    description:
      'Librería de búsqueda avanzada en interfaz necesaria para Controlling y filtros rápidos de teclas.',
    imageUrl: makeEmblemDataUri('SR', 'Interfaz', '#E5C57F'),
    author: 'Jaredlll08',
    version: '1.0.2',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Interfaz',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 77_326,
    fileName: 'Searchables-neoforge-1.21.1-1.0.2.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'fuuu3xnx',
    modrinthSlug: 'searchables',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/searchables',
  },
  {
    id: 'opt-controlling-nf-1211',
    name: 'Controlling',
    description:
      'Añade buscador y detección de conflictos al menú de teclas para organizar atajos de Xaero, JEI y MineColonies.',
    imageUrl: makeEmblemDataUri('CT', 'Interfaz', '#E5C57F'),
    author: 'Jaredlll08',
    version: '19.0.7',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Interfaz',
    dependencies: ['Searchables'],
    incompatibleWith: [],
    sizeBytes: 77_540,
    fileName: 'Controlling-neoforge-1.21.1-19.0.7.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'xv94TkTM',
    modrinthSlug: 'controlling',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/controlling',
  },
  {
    id: 'opt-soundphysics-nf-1211',
    name: 'Sound Physics Remastered',
    description:
      'Reverberación acústica realista en cuevas, salones medievales y bosques junto a Tree Physics.',
    imageUrl: makeEmblemDataUri('SP', 'Física acústica', '#E5C57F'),
    author: 'henkelmax',
    version: '1.21.1-1.5.5',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Física',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 207_659,
    fileName: 'sound-physics-remastered-neoforge-1.21.1-1.5.5.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'qyVF9oeo',
    modrinthSlug: 'sound-physics-remastered',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/sound-physics-remastered',
  },
  {
    id: 'opt-xaeroplus-nf-1211',
    name: 'XaeroPlus',
    description:
      'Amplía Xaero’s Minimap y Xaero’s World Map con atajos de waypoints, zoom extendido y vista de chunks.',
    imageUrl: makeEmblemDataUri('XP', 'Mapas', '#E5C57F'),
    author: 'rfresh2',
    version: '2.37.3',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Mapas',
    dependencies: ["Xaero's Minimap", "Xaero's World Map"],
    incompatibleWith: [],
    sizeBytes: 8_192_576,
    fileName: 'XaeroPlus-2.37.3+neoforge-1.21.1-WM1.47.0-MM26.6.0.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'EnPUzSTg',
    modrinthSlug: 'xaeroplus',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/xaeroplus',
  },
  {
    id: 'opt-freshanimations-rp',
    name: 'Fresh Animations (Paquete visual)',
    description:
      'Mejora las animaciones de aldeanos, fauna y animales de granja sin requerir cambios en el servidor.',
    imageUrl: makeEmblemDataUri('FA', 'Animales', '#E5C57F'),
    author: 'FreshLX',
    version: '1.11.2',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Animales',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 742_790,
    fileName: 'FreshAnimations_v1.11.2_1.20+.zip',
    provider: 'modrinth',
    projectType: 'resourcepack',
    modrinthProjectId: '50dA9Sha',
    modrinthSlug: 'fresh-animations',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/resourcepack/fresh-animations',
  },
  {
    id: 'opt-iris-shaders-nf-1211',
    name: 'Iris Shaders (NeoForge)',
    description:
      'Soporte de iluminación y sombras cinematográficas para vistas de construcción y decoración de tu colonia.',
    imageUrl: makeEmblemDataUri('IR', 'Decoración y Shaders', '#E5C57F'),
    author: 'coderbot',
    version: '1.8.14-mc1.21.1',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Decoración',
    dependencies: ['Sodium'],
    incompatibleWith: ['OptiFine'],
    sizeBytes: 2_540_723,
    fileName: 'iris-neoforge-1.8.14-beta.1+mc1.21.1.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'YL57xq9U',
    modrinthSlug: 'iris',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/iris',
  },
  {
    id: 'opt-effortless-building-nf-1211',
    name: 'Effortless Building',
    description:
      'Herramientas simétricas, líneas, diagonales y círculos para levantar murallas, puentes y edificios con precisión.',
    imageUrl: makeEmblemDataUri('EB', 'Construcción', '#E5C57F'),
    author: 'Requioss',
    version: '4.2',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Construcción',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 958_842,
    fileName: 'effortlessbuilding-4.2+1.21.1.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'DYtfQEYj',
    modrinthSlug: 'effortless-building',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/effortless-building',
  },
  {
    id: 'opt-jade-nf-1211',
    name: 'Jade',
    description:
      'Muestra información contextual en pantalla de bloques, almacenes, cultivos y entidades de MineColonies.',
    imageUrl: makeEmblemDataUri('JD', 'MineColonies e Info', '#E5C57F'),
    author: 'Snownee',
    version: '15.11.0+neoforge',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'MineColonies',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 738_061,
    fileName: 'Jade-1.21.1-NeoForge-15.11.0.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'nvQzSEkH',
    modrinthSlug: 'jade',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/jade',
  },
  {
    id: 'opt-falling-leaves-nf-1211',
    name: 'Falling Leaves',
    description:
      'Añade partículas ambientales de hojas cayendo en bosques y rutas de exploración sin afectar al servidor.',
    imageUrl: makeEmblemDataUri('FL', 'Exploración', '#E5C57F'),
    author: 'Cheaterpaul',
    version: '1.0',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Exploración',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 15_088,
    fileName: 'Falling Leaves-1.0.jar',
    provider: 'modrinth',
    projectType: 'mod',
    modrinthProjectId: 'ALTwwcC5',
    modrinthSlug: 'falling-leaves',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/falling-leaves',
  },
  {
    id: 'opt-ferritecore-cf-1211',
    name: 'FerriteCore (CurseForge)',
    description:
      'Edición oficial vía API CurseForge v1 (requiere x-api-key autorizada en servidor proxy o entorno local).',
    imageUrl: makeEmblemDataUri('CF', 'CurseForge Oficial', '#E5C57F'),
    author: 'malte0811',
    version: 'API v1 · 1.21.1',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Rendimiento',
    dependencies: [],
    incompatibleWith: ['FerriteCore'],
    sizeBytes: 121_559,
    fileName: 'ferritecore-neoforge-1.21.1.jar',
    provider: 'curseforge',
    projectType: 'mod',
    curseForgeProjectId: 429235,
    sourceName: 'CurseForge',
    sourceUrl: 'https://www.curseforge.com/minecraft/mc-mods/ferritecore',
  },
];

/**
 * Validates compatibility BEFORE allowing any addon installation.
 * Blocks Bedrock .mcaddon/.mcpack packages, wrong loaders (e.g. Fabric on NeoForge),
 * wrong Minecraft versions, missing dependencies, and declared conflicts.
 */
export function evaluateAddonCompatibility(
  addon: OptionalAddonEntry,
  config: ServerConfig,
  installedCoreMods: AddonEntry[],
  installedOptionalIds: string[] = []
): AddonCompatibilityResult {
  const reasons: string[] = [];
  const missingDependencies: string[] = [];
  const lowerFile = addon.fileName.toLowerCase();

  // Never mix Minecraft Bedrock addons with Minecraft Java NeoForge mods
  if (
    addon.edition === 'bedrock' ||
    lowerFile.endsWith('.mcaddon') ||
    lowerFile.endsWith('.mcpack') ||
    lowerFile.endsWith('.mcworld')
  ) {
    reasons.push(
      'Archivo de Minecraft Bedrock incompatible con Minecraft Java NeoForge 1.21.1.'
    );
  }

  if (addon.edition !== config.edition) {
    reasons.push(
      `Edición incompatible: requiere ${addon.edition}, instancia actual es ${config.edition}.`
    );
  }

  if (addon.minecraftVersion !== config.minecraftVersion) {
    reasons.push(
      `Versión de Minecraft incompatible: requiere ${addon.minecraftVersion} (actual: ${config.minecraftVersion}).`
    );
  }

  if (addon.loader !== config.loader) {
    reasons.push(
      `Cargador incompatible: requiere ${addon.loader} (actual: ${config.loader} ${config.loaderVersion}).`
    );
  }

  const installedNames = new Set(
    installedCoreMods.map((m) => m.name.toLowerCase())
  );
  for (const id of installedOptionalIds) {
    const match = OPTIONAL_ADDONS_CATALOG.find((a) => a.id === id);
    if (match) installedNames.add(match.name.toLowerCase());
  }

  for (const dep of addon.dependencies || []) {
    if (!installedNames.has(dep.toLowerCase())) {
      missingDependencies.push(dep);
    }
  }
  if (missingDependencies.length > 0) {
    reasons.push(`Faltan dependencias requeridas: ${missingDependencies.join(', ')}.`);
  }

  for (const conflict of addon.incompatibleWith || []) {
    if (installedNames.has(conflict.toLowerCase())) {
      reasons.push(`Incompatible con el mod instalado: ${conflict}.`);
    }
  }

  return {
    compatible: reasons.length === 0,
    reasons,
    missingDependencies,
  };
}
