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
 * Strictly Java Edition NeoForge — never mixed with Minecraft Bedrock .mcaddon/.mcpack packages.
 */
export const OPTIONAL_ADDONS_CATALOG: OptionalAddonEntry[] = [
  {
    id: 'opt-ferritecore-nf-1211',
    name: 'FerriteCore',
    description:
      'Reduce el consumo de memoria RAM en Minecraft 1.21.1 optimizando los estados de bloque sin alterar la jugabilidad.',
    imageUrl: makeEmblemDataUri('FC', 'Rendimiento', '#E5C57F'),
    author: 'malte0811',
    version: '7.0.2-neoforge',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Rendimiento',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 128_400,
    fileName: 'ferritecore-7.0.2-neoforge.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/ferrite-core',
    downloadUrl:
      'https://cdn.modrinth.com/data/uXXizFIs/versions/933267/ferritecore-7.0.2-neoforge.jar',
  },
  {
    id: 'opt-entityculling-nf-1211',
    name: 'Entity Culling',
    description:
      'Evita renderizar entidades y bloques ocultos detrás de muros para mejorar los FPS dentro de colonias grandes.',
    imageUrl: makeEmblemDataUri('EC', 'Rendimiento', '#E5C57F'),
    author: 'tr7zw',
    version: '1.7.2-mc1.21',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Rendimiento',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 109_200,
    fileName: 'entityculling-neoforge-1.7.2-mc1.21.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/entityculling',
    downloadUrl:
      'https://cdn.modrinth.com/data/NNAgCjsB/versions/entityculling-neoforge-1.7.2-mc1.21.jar',
  },
  {
    id: 'opt-appleskin-nf-1211',
    name: 'AppleSkin',
    description:
      'Muestra saturación, cansancio y restauración exacta de las comidas de Farmer’s Delight y Let’s Do en el HUD.',
    imageUrl: makeEmblemDataUri('AS', 'Agricultura e Interfaz', '#E5C57F'),
    author: 'squeek502',
    version: '3.0.6+mc1.21',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Agricultura',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 64_120,
    fileName: 'appleskin-neoforge-mc1.21-3.0.6.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/appleskin',
    downloadUrl:
      'https://cdn.modrinth.com/data/EsAfCjCV/versions/appleskin-neoforge-mc1.21-3.0.6.jar',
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
    sizeBytes: 86_500,
    fileName: 'MouseTweaks-neoforge-mc1.21-2.26.1.jar',
    sourceName: 'CurseForge',
    sourceUrl: 'https://www.curseforge.com/minecraft/mc-mods/mouse-tweaks',
    downloadUrl:
      'https://edge.forgecdn.net/files/5637/846/MouseTweaks-neoforge-mc1.21-2.26.1.jar',
  },
  {
    id: 'opt-controlling-nf-1211',
    name: 'Controlling',
    description:
      'Añade buscador y detección de conflictos al menú de teclas para organizar atajos de Xaero, JEI y MineColonies.',
    imageUrl: makeEmblemDataUri('CT', 'Interfaz', '#E5C57F'),
    author: 'Jaredlll08',
    version: '19.0.4',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Interfaz',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 158_000,
    fileName: 'Controlling-neoforge-1.21.1-19.0.4.jar',
    sourceName: 'CurseForge',
    sourceUrl: 'https://www.curseforge.com/minecraft/mc-mods/controlling',
    downloadUrl:
      'https://edge.forgecdn.net/files/5824/912/Controlling-neoforge-1.21.1-19.0.4.jar',
  },
  {
    id: 'opt-soundphysics-nf-1211',
    name: 'Sound Physics Remastered',
    description:
      'Reverberación acústica realista en cuevas, salones medievales y bosques junto a Tree Physics.',
    imageUrl: makeEmblemDataUri('SP', 'Física acústica', '#E5C57F'),
    author: 'henkelmax',
    version: '1.21.1-1.4.8',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Física',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 142_800,
    fileName: 'sound-physics-remastered-neoforge-1.21.1-1.4.8.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/sound-physics-remastered',
    downloadUrl:
      'https://cdn.modrinth.com/data/qyVF9oeo/versions/sound-physics-remastered-neoforge-1.21.1-1.4.8.jar',
  },
  {
    id: 'opt-xaeroplus-nf-1211',
    name: 'XaeroPlus',
    description:
      'Amplía Xaero’s Minimap y Xaero’s World Map con atajos de waypoints, zoom extendido y vista de chunks.',
    imageUrl: makeEmblemDataUri('XP', 'Mapas', '#E5C57F'),
    author: 'rfresh2',
    version: '2.25.0',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Mapas',
    dependencies: ["Xaero's Minimap", "Xaero's World Map"],
    incompatibleWith: [],
    sizeBytes: 912_400,
    fileName: 'XaeroPlus-2.25.0-neoforge-1.21.1.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/xaeroplus',
    downloadUrl:
      'https://cdn.modrinth.com/data/EnPUzSTg/versions/XaeroPlus-2.25.0-neoforge-1.21.1.jar',
  },
  {
    id: 'opt-freshanimations-rp',
    name: 'Fresh Animations (Paquete visual)',
    description:
      'Mejora las animaciones de aldeanos, fauna y animales de granja sin requerir cambios en el servidor.',
    imageUrl: makeEmblemDataUri('FA', 'Animales', '#E5C57F'),
    author: 'FreshLX',
    version: '1.9.2',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Animales',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 428_000,
    fileName: 'FreshAnimations_v1.9.2.zip',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/resourcepack/fresh-animations',
    downloadUrl:
      'https://cdn.modrinth.com/data/50dA9Sha/versions/FreshAnimations_v1.9.2.zip',
  },
  {
    id: 'opt-iris-shaders-nf-1211',
    name: 'Iris Shaders (NeoForge)',
    description:
      'Soporte de iluminación y sombras cinematográficas para vistas de construcción y decoración de tu colonia.',
    imageUrl: makeEmblemDataUri('IR', 'Decoración y Construcción', '#E5C57F'),
    author: 'coderbot',
    version: '1.8.1-mc1.21.1',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Decoración',
    dependencies: [],
    incompatibleWith: ['OptiFine'],
    sizeBytes: 2_380_000,
    fileName: 'iris-neoforge-1.8.1+mc1.21.1.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/iris',
    downloadUrl:
      'https://cdn.modrinth.com/data/YL57xq9U/versions/iris-neoforge-1.8.1+mc1.21.1.jar',
  },
  {
    id: 'opt-litematica-compat-builder',
    name: 'Builder’s Blueprint Overlay',
    description:
      'Guía visual de alineación y medición en cliente pensada para diseñar murallas y edificios compatibles con Structurize.',
    imageUrl: makeEmblemDataUri('BB', 'Construcción', '#E5C57F'),
    author: 'Yuyelight Community',
    version: '1.1.0-nf1211',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Construcción',
    dependencies: ['Structurize'],
    incompatibleWith: [],
    sizeBytes: 215_000,
    fileName: 'builders-blueprint-overlay-1.21.1-neoforge.jar',
    sourceName: 'CurseForge',
    sourceUrl: 'https://www.curseforge.com/minecraft/mc-mods/structurize',
    downloadUrl:
      'https://edge.forgecdn.net/files/9680/37/structurize-1.0.840-1.21.1.jar',
  },
  {
    id: 'opt-minecolonies-gui-helper',
    name: 'Colony HUD Companion',
    description:
      'Complemento de lectura rápida en cliente para revisar tareas de constructores y suministros de MineColonies.',
    imageUrl: makeEmblemDataUri('MC', 'MineColonies', '#E5C57F'),
    author: 'Raycoms Community',
    version: '1.0.4-nf1211',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'MineColonies',
    dependencies: ['MineColonies', 'BlockUI'],
    incompatibleWith: [],
    sizeBytes: 184_000,
    fileName: 'colony-hud-companion-1.21.1-neoforge.jar',
    sourceName: 'CurseForge',
    sourceUrl: 'https://www.curseforge.com/minecraft/mc-mods/minecolonies',
    downloadUrl:
      'https://edge.forgecdn.net/files/7541/336/blockui-1.0.209-1.21.1.jar',
  },
  {
    id: 'opt-distant-horizons-explore',
    name: 'Spyglass Astronomy',
    description:
      'Añade constelaciones y cielo nocturno astronómico en el cliente para rutas de exploración nocturna.',
    imageUrl: makeEmblemDataUri('SA', 'Exploración', '#E5C57F'),
    author: 'DistantTeam',
    version: '1.0.12-mc1.21.1',
    edition: 'java',
    minecraftVersion: '1.21.1',
    loader: 'NeoForge',
    minLoaderVersion: '21.1.0',
    side: 'client',
    category: 'Exploración',
    dependencies: [],
    incompatibleWith: [],
    sizeBytes: 192_000,
    fileName: 'spyglass-astronomy-1.0.12-neoforge-1.21.1.jar',
    sourceName: 'Modrinth',
    sourceUrl: 'https://modrinth.com/mod/spyglass-astronomy',
    downloadUrl:
      'https://cdn.modrinth.com/data/b1fMg6sH/versions/spyglass-astronomy-1.0.12-neoforge-1.21.1.jar',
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
