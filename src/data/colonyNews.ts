export interface ColonyNewsPost {
  id: string;
  dateLabel: string;
  category: string;
  title: string;
  summary: string;
  body: string[];
}

export const INITIAL_COLONY_NEWS: ColonyNewsPost[] = [
  {
    id: 'yuyelight-1-2-0-updater',
    dateLabel: '13 DIC',
    category: 'Actualización 1.2.0',
    title: 'Yuyelight Launcher 1.2.0: autoactualización y catálogo Addons',
    summary:
      'El lanzador ahora se actualiza desde dentro de la app con electron-updater, separa la versión del modpack y estrena la sección Addons.',
    body: [
      'Yuyelight Launcher 1.2.0 incorpora actualización automática mediante GitHub Releases (canal estable y beta opcional) con verificación SHA-512, conservando intactos tu sesión Microsoft, mundos, capturas y configuraciones.',
      'Las actualizaciones del modpack Homestead Colonies (v1.0.0) funcionan de forma independiente al lanzador: solo descargan los archivos modificados, crean copia de seguridad automática y permiten restaurar la versión anterior si algo falla.',
      'Además, se mantienen intactos los 26 mods oficiales en Minecraft 1.21.1 · NeoForge 21.1.268 y se añade la nueva pestaña Addons con comprobación de compatibilidad antes de instalar.',
    ],
  },
  {
    id: 'homestead-launch',
    dateLabel: '13 DIC',
    category: 'Lanzamiento',
    title: 'Homestead Colonies llega a Yuyelight',
    summary:
      'El servidor oficial abre sus puertas con MineColonies, Farmer’s Delight, Let’s Do y 26 mods verificados en NeoForge 21.1.268.',
    body: [
      'Ya está disponible la temporada 01 de Homestead Colonies en Minecraft 1.21.1 con NeoForge 21.1.268. Todo el paquete ha sido ajustado para ofrecer una experiencia cooperativa centrada en construir aldeas vivas, rutas comerciales y granjas artesanales.',
      'Pulsa Jugar desde la pantalla de inicio para descargar el lanzador automático: instalará NeoForge 21.1.268 si aún no lo tienes, sincronizará los 26 mods exactos en una carpeta aislada y añadirá el servidor srv2270762.hstgr.cloud:25565 a tu lista de Multijugador.',
      'Si prefieres usar CurseForge App o Prism Launcher, también puedes exportar el paquete oficial desde el menú de descarga rápida e importarlo en un clic.',
    ],
  },
  {
    id: 'colony-guide',
    dateLabel: '11 DIC',
    category: 'Guía de colonos',
    title: 'Primeros pasos: funda tu colonia y conecta Waystones',
    summary:
      'Consejos rápidos sobre TownTalk, Structurize, Waystones y cómo aprovechar Nature’s Compass para elegir el mejor valle.',
    body: [
      'Antes de colocar tu Ayuntamiento de MineColonies, usa Nature’s Compass para localizar un bioma de pradera alpina (Let’s Do: Meadow) o un valle amplio con recursos cercanos.',
      'Activa el mapa del mundo con la tecla M (Xaero’s World Map) y guarda puntos de referencia con B para coordinar caminos y Waystones entre colonias vecinas.',
      'Recuerda asignar al menos 4 GB de RAM en Ajustes para disfrutar de una carga fluida de estructuras, física de árboles (Tree Physics) y voces de ciudadanos (TownTalk).',
    ],
  },
  {
    id: 'new-world-awaits',
    dateLabel: '01 DIC',
    category: 'Comunidad',
    title: 'Un nuevo mundo espera a sus colonos',
    summary:
      'Normas de convivencia del Valle de Yuyelight, respeto entre asentamientos y comercio compartido.',
    body: [
      'El Valle de Yuyelight está pensado como un mundo compartido a largo plazo donde cada jugador o grupo puede levantar su propia villa sin miedo a perder su progreso.',
      'Respeta siempre el perímetro protegido de las colonias vecinas, replanta bosques o utiliza las granjas comunitarias, y colabora construyendo puentes y caminos señalizados con Supplementaries.',
    ],
  },
];
