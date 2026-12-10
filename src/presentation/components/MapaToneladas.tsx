/**
 * MapaToneladas.tsx — "Mapa de Ayudas"
 * -----------------------------------------------------------------------
 * Los 42 municipios del Valle, pintados según las toneladas aproximadas que
 * han recibido hasta ahora. Es un mapa QUIETO y sencillo:
 *
 *   · Un punto azul: el centro de acopio de la Gobernación, en Cali. De él sale
 *     una línea a cada municipio, y cada municipio dice su total de toneladas.
 *   · Dos puntos naranja: los otros centros de distribución (Cartago y
 *     Buenaventura).
 *   · Al tocar un municipio, el detalle de lo que recibió.
 *
 * NO HAY LÍNEA DE TIEMPO NI DÍAS. El DADI no maneja los despachos por día ni por
 * número: lo que se conoce es el total de toneladas que le llegó a cada
 * municipio. Por eso el mapa no cuenta despachos ni los reproduce día por día.
 *
 * LAS LÍNEAS son un trazo esquemático desde Cali, no la ruta de cada entrega: el
 * consolidado no dice de dónde salió cada despacho.
 *
 * LA ESCALA: seis tonos por cuantiles de lo que recibieron los municipios. Un
 * municipio sin registro va en gris, distinto del tono más claro: «no hay
 * registro» no es «poco».
 *
 * ACCESIBLE: un mapa no se opera con teclado ni lo lee un lector de pantalla.
 * Las mismas cifras están, municipio por municipio, en «¿Cuánta ayuda recibió
 * cada municipio?», y el mapa lo indica.
 * -----------------------------------------------------------------------
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  GeoJSONSource,
  GeoJSONSourceSpecification,
  Map as MapLibreMap,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { CircleHelp, RotateCcw, X } from "lucide-react";
import { useMunicipios, useOtras } from "@/application/hooks/useTablero";
import type { Municipio, OtrasResponse, Zona } from "@/domain/entities";
import { valleMunicipios } from "@/data/valleMunicipios";
import { useIsMobile } from "@/hooks/use-mobile";
import { useFirstVisit } from "@/hooks/use-first-visit";
import { entero, toneladas } from "@/lib/formato";
import { colorDeGrupo } from "@/presentation/data/categorias";
import { buildArcCoordinates, buildPulseGradient, type LngLat } from "./arcGeometry";
import { createArcAnimationEngine } from "./arcAnimationEngine";
import { createArrivalPulseEngine } from "./arrivalPulseEngine";
import { ContextualPanel } from "./ContextualPanel";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

/**
 * El Valle completo (de Buenaventura a Ulloa, de Jamundí a El Águila). Se
 * encuadra con fitBounds y no con centro y zoom fijos: así llena la
 * pantalla igual en un teléfono vertical que en un monitor.
 */
const VALLE: [[number, number], [number, number]] = [
  [-77.55, 3.05],
  [-75.65, 4.95],
];

/** La rampa del mapa original, de menos a más volumen. Es diseño, no dato. */
/**
 * Márgenes con que se encuadra el Valle: dejan sitio a lo que flota sobre el mapa.
 * En celular son mayores: arriba van la fila de botones y la tarjeta de toneladas
 * (unos 190 px) y abajo la línea de tiempo en dos filas; con los márgenes de
 * escritorio la punta norte del Valle quedaba tapada por la tarjeta.
 */
const encuadre = () =>
  typeof window !== "undefined" && window.innerWidth < 768
    ? { top: 195, bottom: 150, left: 16, right: 16 }
    : { top: 110, bottom: 130, left: 24, right: 24 };
const RAMPA = ["#0F3149", "#175A80", "#2181B4", "#3FAEDC", "#86D3F0", "#C6ECFB"] as const;
const SIN_REGISTRO = "#33404B";
const FUERA_DEL_FILTRO = "#102332";
const SELECCIONADO = "#FFD400";

/** El centro de acopio de la Gobernación, desde donde parten las líneas. */
const DANE_CALI = "76001";
// Los otros dos centros de distribución (puntos naranja): Cartago y Buenaventura.
const DANES_PUNTOS = new Set(["76147", "76109"]);
const COLOR_ORIGEN = "#2f6fed";
const COLOR_PUNTO = "#E2690E";
const COLOR_ARCO_TENUE = "rgba(232,236,243,0.45)";
const COLOR_ARCO_PULSO = "#e8ecf3";

/** Grosor de la línea según las toneladas que lleva: crece despacio. */
const anchoDeLinea = (t: number) => 1.4 + Math.sqrt(Math.max(0, t)) * 0.75;

const ESTILO: maplibregl.StyleSpecification = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap",
    },
  },
  layers: [
    // Gris niebla azulado: el fondo tiene que LEERSE como fondo.
    { id: "bg", type: "background", paint: { "background-color": "#33404B" } },
    {
      id: "osm",
      type: "raster",
      source: "osm",
      paint: {
        "raster-opacity": 0.12,
        "raster-saturation": -0.7,
        "raster-brightness-min": 0.25,
        "raster-brightness-max": 0.8,
      },
    },
  ],
};

type Lente = "acumulado" | "jornada";
type FiltroZona = Zona | "todas";
/**
 * «auto»: las líneas solo aparecen cuando hay algo que contar: al elegir un
 * municipio (su línea) o mientras corre la línea de tiempo (las del día).
 * Quietas y todas a la vez saturan el mapa. «ninguna»: nunca.
 */
type ModoRutas = "auto" | "ninguna";

interface Limite {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: unknown;
}
interface Limites {
  type: "FeatureCollection";
  features: Limite[];
}

/** Cortes entre tonos: cuantiles de las toneladas de los municipios con despachos. */
function cortesDe(valores: number[]): number[] {
  const v = valores.filter((x) => x > 0).sort((a, b) => a - b);
  if (v.length === 0) return [];
  const out: number[] = [];
  for (let i = 1; i < RAMPA.length; i++) {
    const q = v[Math.min(v.length - 1, Math.floor((i * v.length) / RAMPA.length))]!;
    // `step` exige cortes estrictamente crecientes.
    if (out.length === 0 || q > out[out.length - 1]!) out.push(q);
  }
  return out;
}

/** Toneladas de un municipio en la ventana que se mira. */
function valorEn(m: Municipio, lente: Lente, fecha: string | null): number {
  if (fecha === null) return m.toneladas;
  let suma = 0;
  for (const d of m.dias ?? []) {
    if (lente === "jornada" ? d.fecha === fecha : d.fecha <= fecha) suma += d.toneladas;
  }
  return suma;
}

export function MapaToneladas() {
  const { data } = useMunicipios();
  const { data: otrasData } = useOtras();
  const municipios = data && data.disponible ? data.municipios : null;
  const otras = otrasData && otrasData.disponible ? otrasData : null;
  if (data && !data.disponible) {
    return (
      <div className="theme-ayudas flex h-full items-center justify-center bg-background px-6 text-center text-foreground/80">
        El mapa no está disponible en este momento.
      </div>
    );
  }
  if (!municipios) {
    return (
      <div className="theme-ayudas flex h-full items-center justify-center bg-background text-sm text-foreground/70">
        Cargando mapa…
      </div>
    );
  }
  return <Mapa municipios={municipios} otras={otras} />;
}

function Mapa({ municipios, otras }: { municipios: Municipio[]; otras: OtrasResponse | null }) {
  const isMobile = useIsMobile();
  const intro = useFirstVisit("mapa-ayudas-intro-v3");
  const [ayuda, setAyuda] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);
  const mapaRef = useRef<MapLibreMap | null>(null);
  const cargado = useRef(false);
  const pulsos = useRef(createArrivalPulseEngine());
  const motor = useRef(createArcAnimationEngine());
  const coordsArcos = useRef(new Map<string, LngLat[]>());
  // «snap»: el cambio salta (no se anima); «advance»: avanzó un día y los arcos nuevos crecen.
  const cambio = useRef<"snap" | "advance">("snap");
  const firmaAsentados = useRef("");
  // ¿Ya movieron el mapa (arrastre, zoom, selección)? Si no, al cambiar el tamaño del
  // contenedor se vuelve a encuadrar el Valle; si sí, se respeta su vista.
  const vistaLibre = useRef(false);
  // Para no reescribir cada cuadro las capas que ya están vacías.
  const crecenVacio = useRef(true);
  const pulsosVacio = useRef(true);

  // Sin línea de tiempo: siempre se ve el total de lo recibido hasta ahora.
  const fecha: string | null = null;
  const lente: Lente = "acumulado";
  const [zona, setZona] = useState<FiltroZona>("todas");
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [rutas, setRutas] = useState<ModoRutas>("auto");
  const [mostrarOtras, setMostrarOtras] = useState(false);
  const [seleccionOtra, setSeleccionOtra] = useState<string | null>(null);
  const [filtrosAbiertos, setFiltrosAbiertos] = useState(false);
  const [vistaToken, setVistaToken] = useState(0);

  const porDane = useMemo(() => new Map(municipios.map((m) => [m.codigoDane, m])), [municipios]);

  // La capa usa códigos DANE válidos y coordenadas del catálogo oficial.
  // Los destinos sin municipio confirmado quedan fuera del mapa.
  const otrasPorMunicipio = useMemo(() => {
    return (otras?.porMunicipio ?? []).flatMap((grupo) => {
      if (!grupo.codigoDane || !grupo.nombre || grupo.toneladas <= 0) return [];
      const municipio = porDane.get(grupo.codigoDane);
      if (!municipio) return [];
      return [{
        ...grupo,
        nombre: municipio.nombre,
        latitud: municipio.latitud,
        longitud: municipio.longitud,
        destinos: grupo.destinos.filter((destino) => Boolean(destino.nombre?.trim())),
      }];
    });
  }, [otras, porDane]);
  const otrasPorDane = useMemo(
    () => new Map(otrasPorMunicipio.map((grupo) => [grupo.codigoDane, grupo])),
    [otrasPorMunicipio],
  );
  const otroReceptorElegido = seleccionOtra ? (otrasPorDane.get(seleccionOtra) ?? null) : null;
  // Cortes fijos: sobre el período entero, para cada lente.
  const cortes = useMemo(() => {
    const totales = municipios.map((m) => m.toneladas);
    const dias: number[] = [];
    for (const m of municipios) for (const d of m.dias ?? []) dias.push(d.toneladas);
    return { acumulado: cortesDe(totales), jornada: cortesDe(dias) };
  }, [municipios]);

  const enZona = useCallback((m: Municipio) => zona === "todas" || m.zona === zona, [zona]);

  /** Lo que se ve en el marcador y en el panel de controles. */
  const resumen = useMemo(() => {
    let t = 0;
    let con = 0;
    for (const m of municipios) {
      if (!enZona(m)) continue;
      const v = valorEn(m, lente, fecha);
      t += v;
      if (v > 0) con += 1;
    }
    return { toneladas: t, municipios: con };
  }, [municipios, enZona, lente, fecha]);

  const zonas = useMemo(
    () => [...new Set(municipios.map((m) => m.zona))].sort((a, b) => a.localeCompare(b, "es")),
    [municipios],
  );
  const elegido = seleccion ? (porDane.get(seleccion) ?? null) : null;

  // Los puntos de distribución (naranja): Cartago y Buenaventura.
  const puntosPorDane = useMemo(
    () =>
      new Set(municipios.filter((m) => DANES_PUNTOS.has(m.codigoDane)).map((m) => m.codigoDane)),
    [municipios],
  );

  const origen = useMemo<LngLat | null>(() => {
    const cali = porDane.get(DANE_CALI);
    return cali ? [cali.longitud, cali.latitud] : null;
  }, [porDane]);

  /**
   * Una línea desde Cali a cada municipio que ha recibido ayuda, con su total.
   * Quietas: no hay línea de tiempo, así que no hay nada que animar.
   */
  const arcosVivos = useMemo(() => {
    if (!origen || rutas === "ninguna") return [];
    return municipios
      .filter((m) => m.codigoDane !== DANE_CALI && enZona(m) && m.toneladas > 0)
      .map((m) => ({ m, clave: `CALI::${m.codigoDane}::total`, peso: m.toneladas }));
  }, [municipios, origen, rutas, enZona]);

  const hayLineas = arcosVivos.length > 0;

  // --- creación del mapa (una sola vez) ---------------------------------
  const limites = useMemo<Limites>(() => {
    const base = valleMunicipios as unknown as Limites;
    return {
      type: "FeatureCollection",
      features: base.features.map((f) => ({
        ...f,
        properties: {
          dane: String(f.properties["municipalityCode"] ?? ""),
          valor: -1,
          estado: 0,
          hoy: 0,
        },
      })),
    };
  }, []);

  useEffect(() => {
    if (!contenedor.current || mapaRef.current) return;
    const map = new maplibregl.Map({
      container: contenedor.current,
      style: ESTILO,
      bounds: VALLE,
      fitBoundsOptions: { padding: encuadre() },
      attributionControl: { compact: true },
      // El mapa ocupa toda la pantalla: sin esto, al bajar por la página con
      // la rueda del ratón (o con un dedo en el celular) el mapa se queda con
      // el gesto, se aleja hasta quedar vacío y la página no baja. Con gestos
      // cooperativos la rueda desplaza la página; para acercar, Ctrl + rueda
      // (o dos dedos en el celular).
      cooperativeGestures: true,
      locale: {
        "CooperativeGesturesHandler.WindowsHelpText":
          "Use Ctrl + rueda del ratón para acercar el mapa",
        "CooperativeGesturesHandler.MacHelpText": "Use ⌘ + rueda del ratón para acercar el mapa",
        "CooperativeGesturesHandler.MobileHelpText": "Use dos dedos para mover el mapa",
      },
    });
    mapaRef.current = map;
    // Abajo a la derecha: a la izquierda vive el panel de zona/líneas y
    // los +/- quedaban pegados o tapados por ese bloque.
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    // Si la persona mueve el mapa, su vista se respeta. Si no, al cambiar el
    // tamaño del contenedor (la barra del navegador del celular que se esconde,
    // girar el teléfono, un iframe que crece) se vuelve a encuadrar el Valle:
    // sin esto el mapa quedaba descentrado o cortado («se desfasa»).
    const marcarLibre = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) vistaLibre.current = true;
    };
    map.on("dragstart", marcarLibre);
    map.on("zoomstart", marcarLibre);

    // Tocar el mapa cuando solo se ve una parte de él (la página quedó a medio
    // camino) lo trae completo a la pantalla: la persona pasa a estar «dentro»
    // del mapa, con su sección alineada arriba, como al llegar por el menú.
    // Solo con un toque o clic, no con un arrastre: maplibre no emite `click`
    // al terminar de arrastrar.
    map.on("click", () => {
      const seccion = contenedor.current?.closest("section");
      const marco = seccion?.parentElement;
      if (!seccion || !marco) return;
      const desfase = seccion.getBoundingClientRect().top - marco.getBoundingClientRect().top;
      if (Math.abs(desfase) < 6) return;
      const quieto = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      seccion.scrollIntoView({ block: "start", behavior: quieto ? "auto" : "smooth" });
    });
    let anchoPrevio = 0;
    let altoPrevio = 0;
    const observador = new ResizeObserver(([entrada]) => {
      const caja = entrada?.contentRect;
      if (!caja || caja.width === 0 || caja.height === 0) return;
      if (Math.abs(caja.width - anchoPrevio) < 1 && Math.abs(caja.height - altoPrevio) < 1) return;
      anchoPrevio = caja.width;
      altoPrevio = caja.height;
      map.resize();
      if (!vistaLibre.current) map.fitBounds(VALLE, { padding: encuadre(), duration: 0 });
    });
    observador.observe(contenedor.current);

    map.on("load", () => {
      map.addSource("municipios", {
        type: "geojson",
        data: limites as unknown as GeoJSONSourceSpecification["data"],
      });
      map.addLayer({
        id: "relleno",
        type: "fill",
        source: "municipios",
        paint: {
          "fill-color": SIN_REGISTRO,
          "fill-opacity": 0.86,
          "fill-color-transition": { duration: 320, delay: 0 },
          "fill-opacity-transition": { duration: 200, delay: 0 },
        },
      });
      map.addLayer({
        id: "borde",
        type: "line",
        source: "municipios",
        paint: { "line-color": "#FBF8C6", "line-width": 0.8, "line-opacity": 0.32 },
      });
      // Los que reciben ayuda el día que se está viendo: un borde claro, para que
      // «ese día ya sale marcado» se vea aunque el color ya venga de días anteriores.
      map.addLayer({
        id: "borde-hoy",
        type: "line",
        source: "municipios",
        filter: ["==", ["get", "hoy"], 1],
        paint: { "line-color": "#FFFFFF", "line-width": 2.2, "line-opacity": 0.95 },
      });
      map.addLayer({
        id: "borde-elegido",
        type: "line",
        source: "municipios",
        filter: ["==", ["get", "estado"], 2],
        paint: { "line-color": SELECCIONADO, "line-width": 2.4 },
      });
      // Las líneas: las que están creciendo, en el color del origen, y las ya
      // asentadas, por las que viaja un pulso de luz.
      map.addSource("arcos-creciendo", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "arcos-creciendo-line",
        type: "line",
        source: "arcos-creciendo",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": COLOR_ORIGEN, "line-width": ["get", "ancho"], "line-opacity": 0.95 },
      });
      map.addSource("arcos-asentados", {
        type: "geojson",
        lineMetrics: true,
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "arcos-asentados-line",
        type: "line",
        source: "arcos-asentados",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-width": ["get", "ancho"],
          "line-gradient": buildPulseGradient(0, COLOR_ARCO_TENUE, COLOR_ARCO_PULSO, 0.06) as never,
        },
      });
      // Cali: centro de acopio y punto de distribución. Siempre visible, y el más grande.
      map.addSource("origen", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "origen",
        type: "circle",
        source: "origen",
        paint: {
          "circle-radius": 9,
          "circle-color": COLOR_ORIGEN,
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2.4,
        },
      });

      // Puntos de distribución dentro de un municipio.
      map.addSource("puntos", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "puntos",
        type: "circle",
        source: "puntos",
        paint: {
          "circle-radius": 6,
          // Un poco arriba del centro: no tapa la cifra del municipio.
          "circle-translate": [0, -16],
          "circle-color": COLOR_PUNTO,
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2.4,
        },
      });

      // Pulso de llegada: un anillo que nace en el centro del municipio.
      map.addSource("pulsos", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "pulsos",
        type: "circle",
        source: "pulsos",
        paint: {
          "circle-radius": ["get", "radio"],
          "circle-color": "rgba(0,0,0,0)",
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2,
          "circle-stroke-opacity": ["get", "opacidad"],
        },
      });
      // Etiquetas: el nombre de cada municipio con ayuda en la ventana.
      map.addSource("etiquetas", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "etiquetas",
        type: "symbol",
        source: "etiquetas",
        minzoom: 7.4,
        layout: {
          "text-field": ["get", "texto"],
          "text-size": 11,
          "text-font": ["Open Sans Semibold"],
          "text-allow-overlap": false,
        },
        paint: { "text-color": "#FFFFFF", "text-halo-color": "#0F3149", "text-halo-width": 1.6 },
      });

      // Capa opcional e independiente: ubicación de entidades receptoras de
      // Otras ayudas. No altera el color ni el total de los municipios.
      map.addSource("otras-receptores", {
        type: "geojson",
        promoteId: "dane",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "otras-receptores",
        type: "circle",
        source: "otras-receptores",
        layout: { visibility: "none" },
        paint: {
          // Al pasar el mouse crece un poco: así se nota que no es un
          // municipio pintado, sino un receptor de Otras ayudas.
          "circle-radius": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            13,
            9,
          ],
          "circle-color": "#C35E9A",
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            3.2,
            2.5,
          ],
        },
      });

      const tipOtras = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 14,
        className: "mapa-tip-otras",
        maxWidth: "220px",
      });
      let daneHoverOtras: string | null = null;

      map.on("mouseenter", "relleno", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "relleno", () => (map.getCanvas().style.cursor = ""));
      map.on("click", "relleno", (e) => {
        if (map.queryRenderedFeatures(e.point, { layers: ["otras-receptores"] }).length > 0) return;
        const dane = String(e.features?.[0]?.properties?.["dane"] ?? "");
        setSeleccionOtra(null);
        setSeleccion((s) => (s === dane ? null : dane));
      });
      map.on("mouseenter", "otras-receptores", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        const dane = String(f?.properties?.["dane"] ?? "");
        if (daneHoverOtras && daneHoverOtras !== dane) {
          map.setFeatureState({ source: "otras-receptores", id: daneHoverOtras }, { hover: false });
        }
        daneHoverOtras = dane || null;
        if (dane) map.setFeatureState({ source: "otras-receptores", id: dane }, { hover: true });

        const nombre = String(f?.properties?.["nombre"] ?? "");
        const t = Number(f?.properties?.["toneladas"] ?? 0);
        const geom = f?.geometry;
        const coords =
          geom && geom.type === "Point" ? (geom.coordinates as [number, number]) : null;
        if (!coords) return;
        tipOtras
          .setLngLat([coords[0]!, coords[1]!])
          .setHTML(
            `<div class="tip-otras">
              <p class="tip-otras-etiqueta">Otras ayudas</p>
              <p class="tip-otras-nombre">${escapeHtml(nombre)}</p>
              <p class="tip-otras-dato">${escapeHtml(toneladas(t))} · no suma al municipio</p>
            </div>`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "otras-receptores", () => {
        map.getCanvas().style.cursor = "";
        if (daneHoverOtras) {
          map.setFeatureState({ source: "otras-receptores", id: daneHoverOtras }, { hover: false });
          daneHoverOtras = null;
        }
        tipOtras.remove();
      });
      map.on("click", "otras-receptores", (e) => {
        tipOtras.remove();
        const dane = String(e.features?.[0]?.properties?.["dane"] ?? "");
        if (!dane) return;
        setSeleccion(null);
        setSeleccionOtra((actual) => (actual === dane ? null : dane));
      });
      cargado.current = true;
      setVistaToken((n) => n + 1); // fuerza el primer pintado
    });

    return () => {
      observador.disconnect();
      cargado.current = false;
      map.remove();
      mapaRef.current = null;
    };
  }, [limites]);

  // --- pintado: se rehace al cambiar la ventana, el filtro o la selección ---
  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current) return;
    const src = map.getSource("municipios") as GeoJSONSource | undefined;
    if (!src) return;

    const cortesLente = cortes[lente];
    const feats = limites.features.map((f) => {
      const dane = String(f.properties["dane"]);
      const m = porDane.get(dane);
      const valor = m ? valorEn(m, lente, fecha) : 0;
      const filtrado = m ? !enZona(m) : false;
      return {
        ...f,
        properties: {
          dane,
          valor: valor > 0 ? valor : -1,
          estado: dane === seleccion ? 2 : filtrado ? 1 : 0,
          hoy: 0,
        },
      };
    });
    src.setData({ type: "FeatureCollection", features: feats } as never);

    const escala: ExpressionSpecification =
      cortesLente.length === 0
        ? ["literal", SIN_REGISTRO]
        : [
            "step",
            ["get", "valor"],
            RAMPA[0],
            ...cortesLente.flatMap((c, i) => [c, RAMPA[Math.min(i + 1, RAMPA.length - 1)]!]),
          ];
    map.setPaintProperty("relleno", "fill-color", [
      "case",
      ["==", ["get", "estado"], 2],
      SELECCIONADO,
      ["==", ["get", "estado"], 1],
      FUERA_DEL_FILTRO,
      ["<", ["get", "valor"], 0],
      SIN_REGISTRO,
      escala,
    ] as ExpressionSpecification);
    map.setPaintProperty("relleno", "fill-opacity", [
      "case",
      ["==", ["get", "estado"], 1],
      0.12,
      0.88,
    ] as ExpressionSpecification);

    // Etiquetas: solo los municipios con ayuda visible.
    const et = municipios
      .filter((m) => enZona(m) && valorEn(m, lente, fecha) > 0)
      .map((m) => ({
        type: "Feature" as const,
        properties: { texto: `${m.nombre}\n${toneladas(valorEn(m, lente, fecha))}` },
        geometry: { type: "Point" as const, coordinates: [m.longitud, m.latitud] },
      }));
    (map.getSource("etiquetas") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: et,
    } as never);
  }, [municipios, porDane, limites, cortes, lente, fecha, zona, seleccion, enZona, vistaToken]);

  // Los puntos de otras ayudas se actualizan aparte de la capa municipal.
  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current) return;
    (map.getSource("otras-receptores") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: otrasPorMunicipio.map((grupo) => ({
        type: "Feature" as const,
        id: grupo.codigoDane,
        properties: {
          dane: grupo.codigoDane,
          nombre: grupo.nombre,
          toneladas: grupo.toneladas,
        },
        geometry: { type: "Point" as const, coordinates: [grupo.longitud, grupo.latitud] },
      })),
    } as never);
  }, [otrasPorMunicipio, vistaToken]);

  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current || !map.getLayer("otras-receptores")) return;
    map.setLayoutProperty("otras-receptores", "visibility", mostrarOtras ? "visible" : "none");
  }, [mostrarOtras, vistaToken]);

  // --- el punto de origen, solo cuando hay líneas ---
  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current) return;
    (map.getSource("origen") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: origen
        ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: origen } }]
        : [],
    } as never);
  }, [origen, vistaToken]);

  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current) return;
    (map.getSource("puntos") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: municipios
        .filter((m) => DANES_PUNTOS.has(m.codigoDane))
        .map((m) => ({
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: [m.longitud, m.latitud] },
        })),
    } as never);
  }, [municipios, vistaToken]);

  // --- las líneas: se sincronizan con el motor de animación ---
  useEffect(() => {
    if (!origen) return;
    const ahora = performance.now();
    const claves = arcosVivos.map((x) => x.clave);
    const pesos: Record<string, number> = {};
    for (const x of arcosVivos) {
      pesos[x.clave] = x.peso;
      if (!coordsArcos.current.has(x.clave)) {
        coordsArcos.current.set(x.clave, buildArcCoordinates(origen, [x.m.longitud, x.m.latitud]));
      }
    }
    if (cambio.current === "advance") {
      // Empezó un día: las líneas de ese día salen en cascada desde Cali.
      motor.current.sync(claves, pesos);
      for (const x of arcosVivos) motor.current.enter(x.clave, ahora, { weight: x.peso });
    } else {
      // Un salto (buscar, filtrar, cambiar de modo): las líneas aparecen ya asentadas.
      motor.current.snapTo(claves, pesos, ahora);
    }
    cambio.current = "snap";
  }, [arcosVivos, origen]);

  useEffect(() => {
    let raf = 0;
    // El mapa está quieto: sin línea de tiempo no hay nada que animar.
    const quieto = true;

    /** Traduce un cuadro del motor a las capas de MapLibre. */
    const dibujarArcos = (map: MapLibreMap, ahora: number, sinMovimiento: boolean) => {
      const cuadro = motor.current.tick(ahora);
      const peso = (clave: string) => {
        const dane = clave.split("::")[1] ?? "";
        const m = porDane.get(dane);
        return m ? m.toneladas : 0;
      };
      // Cuando un arco termina de crecer, el municipio pulsa: la ayuda llegó.
      for (const a of cuadro.justSettled) {
        const dane = a.key.split("::")[1];
        if (dane) pulsos.current.spawn(dane, ahora);
      }

      const crecen = map.getSource("arcos-creciendo") as GeoJSONSource | undefined;
      const hayCrecen = cuadro.growing.length > 0;
      if (hayCrecen || !crecenVacio.current)
        crecen?.setData({
          type: "FeatureCollection",
          features: cuadro.growing.flatMap((a) => {
            const completo = coordsArcos.current.get(a.key);
            if (!completo || completo.length < 2) return [];
            const corte = Math.max(
              2,
              Math.floor(completo.length * (sinMovimiento ? 1 : a.sampleFraction)),
            );
            return [
              {
                type: "Feature" as const,
                properties: { ancho: anchoDeLinea(a.weight || peso(a.key)) },
                geometry: { type: "LineString" as const, coordinates: completo.slice(0, corte) },
              },
            ];
          }),
        } as never);
      crecenVacio.current = !hayCrecen;

      // Los asentados solo se reescriben si cambia el conjunto: el pulso es
      // una propiedad de pintura, no de la fuente.
      const firma = cuadro.settled.map((a) => `${a.key}:${Math.round(a.weight * 10)}`).join("|");
      if (firma !== firmaAsentados.current) {
        firmaAsentados.current = firma;
        (map.getSource("arcos-asentados") as GeoJSONSource | undefined)?.setData({
          type: "FeatureCollection",
          features: cuadro.settled.flatMap((a) => {
            const completo = coordsArcos.current.get(a.key);
            if (!completo || completo.length < 2) return [];
            return [
              {
                type: "Feature" as const,
                properties: { ancho: anchoDeLinea(a.weight || peso(a.key)) },
                geometry: { type: "LineString" as const, coordinates: completo },
              },
            ];
          }),
        } as never);
      }
      if (map.getLayer("arcos-asentados-line")) {
        map.setPaintProperty(
          "arcos-asentados-line",
          "line-gradient",
          buildPulseGradient(
            sinMovimiento ? 0 : cuadro.pulseLoopT,
            COLOR_ARCO_TENUE,
            COLOR_ARCO_PULSO,
            0.06,
          ) as never,
        );
      }
    };

    const pasos = () => {
      const map = mapaRef.current;
      const src = map?.getSource("pulsos") as GeoJSONSource | undefined;
      if (map && src && cargado.current) {
        const ahora = performance.now();
        const cuadros = quieto ? [] : pulsos.current.tick(ahora);
        dibujarArcos(map, ahora, quieto);
        if (cuadros.length > 0 || !pulsosVacio.current)
          src.setData({
            type: "FeatureCollection",
            features: cuadros.flatMap((c) => {
              const m = porDane.get(c.destinoId);
              if (!m) return [];
              return [
                {
                  type: "Feature" as const,
                  properties: { radio: 6 + c.progress * 30, opacidad: 0.85 * (1 - c.progress) },
                  geometry: { type: "Point" as const, coordinates: [m.longitud, m.latitud] },
                },
              ];
            }),
          } as never);
        pulsosVacio.current = cuadros.length === 0;
      }
      raf = requestAnimationFrame(pasos);
    };
    raf = requestAnimationFrame(pasos);
    return () => cancelAnimationFrame(raf);
  }, [porDane]);

  const reiniciar = () => {
    setRutas("auto");
    setZona("todas");
    setSeleccion(null);
    setSeleccionOtra(null);
    setMostrarOtras(false);
    vistaLibre.current = false;
    mapaRef.current?.fitBounds(VALLE, { padding: encuadre(), duration: 600 });
  };

  // Al elegir un municipio se acerca a él.
  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current || !elegido) return;
    vistaLibre.current = true;
    map.flyTo({
      center: [elegido.longitud, elegido.latitud],
      zoom: Math.max(map.getZoom(), 8.6),
      duration: 700,
      essential: false,
    });
  }, [elegido]);

  useEffect(() => {
    const map = mapaRef.current;
    if (!map || !cargado.current || !otroReceptorElegido) return;
    vistaLibre.current = true;
    map.flyTo({
      center: [otroReceptorElegido.longitud, otroReceptorElegido.latitud],
      zoom: Math.max(map.getZoom(), 8.6),
      duration: 700,
      essential: false,
    });
  }, [otroReceptorElegido]);

  return (
    <div className="theme-ayudas relative h-full min-h-[26rem] w-full overflow-hidden bg-background">
      <div
        ref={contenedor}
        // `h-full w-full`, NO `absolute inset-0`: MapLibre le pone `position:
        // relative` a su contenedor y eso anulaba el posicionamiento absoluto,
        // con lo que el contenedor colapsaba (el mapa quedaba en 300 px).
        className="h-full w-full"
        role="img"
        aria-label="Mapa del Valle del Cauca con las toneladas aproximadas recibidas por cada municipio. Las mismas cifras están en la lista de municipios."
      />

      <BarraSuperior
        seleccion={otroReceptorElegido?.nombre ?? elegido?.nombre ?? null}
        onReiniciar={reiniciar}
        onTodo={() => { setSeleccion(null); setSeleccionOtra(null); }}
        origenVisible={origen !== null}
        conPuntos={puntosPorDane.size > 0}
        hayOtras={otrasPorMunicipio.length > 0}
        mostrarOtras={mostrarOtras}
        onToggleOtras={() => setMostrarOtras((visible) => !visible)}
        onAyuda={() => setAyuda(true)}
      />
      {/* Con un municipio elegido, el panel ya trae sus cifras: el marcador
          del total se oculta para no taparse con él. */}
      {!elegido && !otroReceptorElegido && <Marcador toneladas={resumen.toneladas} municipios={resumen.municipios} />}

      {!isMobile && (
        <PanelControles
          zona={zona}
          setZona={setZona}
          zonas={zonas}
          rutas={rutas}
          setRutas={setRutas}
        />
      )}
      {isMobile && !elegido && !otroReceptorElegido && (
        <>
          <button
            type="button"
            onClick={() => setFiltrosAbiertos((v) => !v)}
            aria-expanded={filtrosAbiertos}
            className="pointer-events-auto absolute bottom-[8.5rem] left-3 z-10 min-h-11 rounded-full border border-border bg-surface/95 px-4 text-sm font-semibold text-foreground shadow-sm backdrop-blur"
          >
            {filtrosAbiertos ? "Cerrar filtros" : "Filtros"}
          </button>
          {filtrosAbiertos && (
            <div className="pointer-events-auto absolute inset-x-3 bottom-[11.75rem] z-10 max-h-[45dvh] overflow-y-auto">
              <PanelControles
                enLinea
                zona={zona}
                setZona={setZona}
                zonas={zonas}
                rutas={rutas}
                setRutas={setRutas}
              />
            </div>
          )}
        </>
      )}

      {elegido && (
        <ContextualPanel
          isMobile={isMobile}
          title={elegido.nombre}
          subtitle={`Zona ${elegido.zona}`}
          onClose={() => setSeleccion(null)}
          transitionKey={elegido.codigoDane}
        >
          <DetalleMunicipio
            municipio={elegido}
            esPunto={puntosPorDane.has(elegido.codigoDane)}
            esCali={elegido.codigoDane === DANE_CALI}
            otras={otrasPorDane.get(elegido.codigoDane) ?? null}
            onVerOtras={() => {
              const dane = elegido.codigoDane;
              setMostrarOtras(true);
              setSeleccion(null);
              setSeleccionOtra(dane);
            }}
          />
        </ContextualPanel>
      )}

      {otroReceptorElegido && (
        <ContextualPanel
          isMobile={isMobile}
          title={otroReceptorElegido.nombre}
          subtitle="Ubicación reportada de receptores"
          onClose={() => setSeleccionOtra(null)}
          transitionKey={`otras-${otroReceptorElegido.codigoDane}`}
        >
          <DetalleOtras grupo={otroReceptorElegido} />
        </ContextualPanel>
      )}

      {(intro.show || ayuda) && (
        <ComoLeer
          onCerrar={() => {
            intro.dismiss();
            setAyuda(false);
          }}
        />
      )}
    </div>
  );
}

/* ── Piezas de interfaz (las del mapa original) ─────────────────────── */

function BarraSuperior({
  seleccion,
  onReiniciar,
  onTodo,
  origenVisible,
  conPuntos,
  hayOtras,
  mostrarOtras,
  onToggleOtras,
  onAyuda,
}: {
  seleccion: string | null;
  onReiniciar: () => void;
  onTodo: () => void;
  origenVisible: boolean;
  conPuntos: boolean;
  hayOtras: boolean;
  mostrarOtras: boolean;
  onToggleOtras: () => void;
  onAyuda: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[calc(1rem+env(safe-area-inset-top))] z-10 flex flex-wrap items-center gap-2 pl-[calc(4.75rem+env(safe-area-inset-left))] pr-4 md:flex-col md:items-start md:px-4">
      <div className="max-md:contents md:flex md:flex-wrap md:items-center md:gap-2">
        <div className="pointer-events-auto hidden items-center rounded-full border border-border bg-surface/95 px-3.5 py-1.5 text-sm font-semibold text-foreground shadow-sm backdrop-blur md:flex">
          Ayudas Humanitarias
        </div>
        <nav
          aria-label="Ubicación actual"
          className="pointer-events-auto flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-border bg-surface/95 px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur md:min-h-0"
        >
          <button
            type="button"
            onClick={onTodo}
            disabled={!seleccion}
            className={`rounded-full px-1.5 py-2 md:py-0.5 ${seleccion ? "text-muted-foreground hover:text-foreground" : "text-primary"}`}
          >
            Valle del Cauca
          </button>
          {seleccion && (
            <>
              <span aria-hidden className="text-muted-foreground">
                ›
              </span>
              <span className="max-w-[10rem] truncate text-foreground/90">{seleccion}</span>
            </>
          )}
        </nav>
        <button
          type="button"
          onClick={onToggleOtras}
          aria-pressed={mostrarOtras}
          aria-label={mostrarOtras ? "Ocultar Otras ayudas en el mapa" : "Mostrar Otras ayudas en el mapa"}
          className={`pointer-events-auto flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold shadow-sm backdrop-blur transition-colors hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F7A4C7] md:text-sm ${
            mostrarOtras
              ? "border-[#C35E9A] bg-[#C35E9A] text-white"
              : "border-[#C35E9A] bg-surface/95 text-foreground hover:bg-[#FFF0F6]"
          }`}
        >
          <i aria-hidden className={`block size-2.5 shrink-0 rounded-full ${mostrarOtras ? "bg-white" : "bg-[#C35E9A]"}`} />
          <span>Otras ayudas</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${mostrarOtras ? "bg-white text-[#743454]" : "bg-[#F7D8E7] text-[#743454]"}`}>
            {mostrarOtras ? "Ocultar" : "Ver"}
          </span>
        </button>
        {mostrarOtras && !hayOtras && (
          <p role="status" className="pointer-events-auto max-w-xs rounded-xl border border-border bg-surface/95 px-3 py-2 text-xs leading-5 text-foreground shadow-sm backdrop-blur">
            No hay receptores con municipio identificado para mostrar.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onReiniciar}
        className="pointer-events-auto flex size-11 items-center justify-center gap-1.5 rounded-full border border-border bg-surface/95 text-xs font-semibold text-foreground shadow-sm backdrop-blur hover:bg-surface-raised active:bg-surface-raised md:size-auto md:min-h-9 md:px-3 md:py-1.5"
      >
        <RotateCcw aria-hidden className="size-4 md:size-3.5" />
        <span className="sr-only md:not-sr-only">Reiniciar vista</span>
      </button>
      <button
        type="button"
        onClick={onAyuda}
        className="pointer-events-auto flex size-11 items-center justify-center gap-1.5 rounded-full border border-border bg-surface/95 text-xs font-semibold text-foreground shadow-sm backdrop-blur hover:bg-surface-raised active:bg-surface-raised md:size-auto md:min-h-9 md:px-3 md:py-1.5"
      >
        <CircleHelp aria-hidden className="size-4 md:size-3.5" />
        <span className="sr-only md:not-sr-only">¿Cómo leer este mapa?</span>
      </button>
      {(origenVisible || conPuntos || mostrarOtras) && (
        <p className="pointer-events-auto hidden flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border border-border bg-surface/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur md:flex">
          {origenVisible && (
            <span className="flex items-center gap-2">
              <i
                aria-hidden
                className="block size-2.5 shrink-0 rounded-full"
                style={{ background: COLOR_ORIGEN }}
              />
              Cali: centro de acopio
            </span>
          )}
          {conPuntos && (
            <span className="flex items-center gap-2">
              <i
                aria-hidden
                className="block size-2.5 shrink-0 rounded-full"
                style={{ background: COLOR_PUNTO }}
              />
              Punto de distribución
            </span>
          )}
          {mostrarOtras && (
            <span className="flex items-center gap-2">
              <i aria-hidden className="block size-2.5 shrink-0 rounded-full bg-[#C35E9A]" />
              Otras ayudas (receptores)
            </span>
          )}
        </p>
      )}
    </div>
  );
}

/** El marcador de «Ayuda entregada», con dígitos que ruedan al cambiar. */
function Marcador({ toneladas: valor, municipios }: { toneladas: number; municipios: number }) {
  return (
    <div className="pointer-events-none absolute inset-x-3 top-[calc(4.5rem+env(safe-area-inset-top))] z-10 select-none md:inset-x-auto md:right-4 md:top-[calc(1rem+env(safe-area-inset-top))] md:w-[19rem]">
      <div className="flex items-center gap-4 rounded-xl border border-white/12 bg-[#0B3049]/85 px-4 py-3 shadow-lg backdrop-blur md:block md:px-6 md:py-5">
        <div className="min-w-0 flex-1 md:flex-none">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#22ABE2] md:text-[13px]">
            Ayuda entregada
          </p>
          <div className="mt-1 flex items-baseline gap-1.5 md:mt-1.5">
            <Rodillo valor={valor} className="text-[34px] sm:text-[42px] md:text-[52px]" />
            <span className="text-lg font-bold text-[#22ABE2] md:text-2xl">toneladas</span>
          </div>
          <p className="mt-1.5 text-xs text-[#6B93AA] md:mt-3 md:text-sm">
            Total del Valle, hasta ahora
          </p>
        </div>
        <div className="flex shrink-0 items-baseline gap-2 border-l border-white/12 pl-4 md:mt-3 md:border-l-0 md:border-t md:pl-0 md:pt-3">
          <Rodillo valor={municipios} entero className="text-lg md:text-[24px]" />
          <span className="text-xs font-semibold text-[#A8CFE2] md:text-sm">municipios</span>
        </div>
      </div>
    </div>
  );
}

function Rodillo({
  valor,
  entero: soloEntero = false,
  className = "",
}: {
  valor: number;
  entero?: boolean;
  className?: string;
}) {
  // Hasta 10 t se muestra un decimal: con enteros, un día de 0,6 t diría «1».
  const decimales = !soloEntero && valor < 10 && valor > 0 ? 1 : 0;
  const texto = new Intl.NumberFormat("es-CO", {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(Math.max(0, valor));
  return (
    <span
      className={`inline-flex font-extrabold leading-none tabular-nums text-white ${className}`}
      role="img"
      aria-label={texto}
    >
      {texto.split("").map((c, i) =>
        /\d/.test(c) ? (
          <Digito key={i} digito={Number(c)} />
        ) : (
          <span key={i} aria-hidden className="px-[0.02em]">
            {c}
          </span>
        ),
      )}
    </span>
  );
}

const DIGITOS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function Digito({ digito }: { digito: number }) {
  return (
    <span
      aria-hidden
      className="relative inline-block h-[1em] w-[0.58em] overflow-hidden align-baseline"
    >
      <span
        className="absolute inset-x-0 top-0 transition-transform duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
        style={{ transform: `translateY(${-digito * 10}%)` }}
      >
        {DIGITOS.map((n) => (
          <span key={n} className="block h-[1em] text-center leading-[1em]">
            {n}
          </span>
        ))}
      </span>
    </span>
  );
}

function PanelControles({
  zona,
  setZona,
  zonas,
  rutas,
  setRutas,
  enLinea = false,
}: {
  zona: FiltroZona;
  setZona: (z: FiltroZona) => void;
  zonas: Zona[];
  rutas: ModoRutas;
  setRutas: (r: ModoRutas) => void;
  enLinea?: boolean;
}) {
  return (
    <aside
      className={`pointer-events-auto z-10 max-w-full rounded-xl border border-border bg-surface/95 p-2.5 shadow-lg backdrop-blur ${
        enLinea
          ? "w-full"
          : "absolute bottom-[calc(1rem+env(safe-area-inset-bottom))] left-4 w-[min(22rem,calc(100%-2rem))]"
      }`}
    >
      {/* Tres columnas: con 5 opciones (Todas + 4 zonas) quedan 3 arriba y
          2 abajo del mismo ancho. Antes era flex-wrap y «Sur» quedaba sola
          bajo una fila de cuatro, como un botón suelto. */}
      <div
        className="grid grid-cols-3 gap-1 rounded-lg bg-background/70 p-1"
        role="group"
        aria-label="Filtrar por zona"
      >
        {(["todas", ...zonas] as FiltroZona[]).map((z) => (
          <Boton key={z} activo={zona === z} onClick={() => setZona(z)}>
            {z === "todas" ? "Todas" : z}
          </Boton>
        ))}
      </div>

      <div
        className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-background/70 p-1"
        role="group"
        aria-label="Líneas de entrega"
      >
        <Boton activo={rutas === "auto"} onClick={() => setRutas("auto")}>
          Mostrar líneas
        </Boton>
        <Boton activo={rutas === "ninguna"} onClick={() => setRutas("ninguna")}>
          Ocultar líneas
        </Boton>
      </div>
    </aside>
  );
}

function Boton({
  activo,
  onClick,
  children,
  deshabilitado = false,
  titulo,
}: {
  activo: boolean;
  onClick: () => void;
  children: React.ReactNode;
  deshabilitado?: boolean;
  titulo?: string | undefined;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={deshabilitado}
      title={titulo}
      aria-pressed={activo}
      className={`min-h-11 w-full rounded-md px-2 py-2 text-center text-[12px] font-semibold leading-tight transition disabled:cursor-not-allowed disabled:opacity-40 md:min-h-9 md:text-[13px] ${
        activo
          ? "bg-primary text-primary-foreground shadow-sm"
          : "text-muted-foreground hover:bg-surface-raised hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function DetalleOtras({
  grupo,
}: {
  grupo: NonNullable<OtrasResponse["porMunicipio"]>[number] & {
    latitud: number;
    longitud: number;
  };
}) {
  const destinos = grupo.destinos.filter((destino) => destino.toneladas > 0);
  return (
    <div className="space-y-4 px-4 pb-6 pt-3 text-foreground">
      <div>
        <b className="block text-4xl font-extrabold leading-none tabular-nums text-white">
          {toneladas(grupo.toneladas)}
        </b>
        <span className="mt-1 block text-sm text-[#A8CFE2]">Otras ayudas reportadas para receptores ubicados aquí</span>
      </div>
      <p className="rounded-lg bg-white/[0.06] px-3.5 py-3 text-sm leading-6 text-[#D6EAF4]">
        La ubicación corresponde al municipio reportado del receptor. No confirma el lugar de distribución y estas toneladas no se suman a las entregas directas del municipio.
      </p>
      {destinos.length > 0 && (
        <section>
          <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-[#22ABE2]">
            Receptores reportados
          </h4>
          <ul className="mt-2 space-y-3">
            {destinos.map((destino) => (
              <li key={`${destino.nombre}-${destino.grupo ?? ""}`} className="border-b border-white/10 pb-2 last:border-0">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{destino.nombre}</span>
                  <b className="shrink-0 tabular-nums">{toneladas(destino.toneladas)}</b>
                </div>
                {destino.grupo && <span className="mt-1 block text-xs text-[#A8CFE2]">{destino.grupo}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** El detalle de un municipio: lo que recibió, qué, y cuándo. */
function DetalleMunicipio({
  municipio: m,
  esPunto,
  esCali,
  otras,
  onVerOtras,
}: {
  municipio: Municipio;
  esPunto: boolean;
  esCali: boolean;
  otras: (NonNullable<OtrasResponse["porMunicipio"]>[number] & {
    latitud: number;
    longitud: number;
  }) | null;
  onVerOtras: () => void;
}) {
  // Las categorías en 0 no dicen nada: se omiten.
  const categorias = m.categorias.filter((c) => c.toneladas > 0);
  const maxCat = Math.max(1, ...categorias.map((c) => c.toneladas));
  return (
    <div className="space-y-5 px-4 pb-6 pt-3 text-foreground">
      <div>
        <b className="block text-4xl font-extrabold leading-none tabular-nums text-white">
          {toneladas(m.toneladas)}
        </b>
        <span className="mt-1 block text-sm text-[#A8CFE2]">toneladas aproximadas</span>
      </div>

      {esCali && (
        <section
          className="rounded-lg border-l-[3px] bg-white/[0.06] px-3.5 py-3"
          style={{ borderLeftColor: COLOR_ORIGEN }}
        >
          <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-[#7FA8F5]">
            Centro de acopio
          </h4>
        </section>
      )}

      {esPunto && (
        <section
          className="rounded-lg border-l-[3px] bg-white/[0.06] px-3.5 py-3"
          style={{ borderLeftColor: COLOR_PUNTO }}
        >
          <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-[#F29A55]">
            Punto de distribución
          </h4>
        </section>
      )}

      {otras && otras.toneladas > 0 && (
        <button
          type="button"
          onClick={onVerOtras}
          className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-[#C35E9A]/50 bg-[#C35E9A]/15 px-3.5 py-3 text-left transition hover:bg-[#C35E9A]/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F7A4C7]"
        >
          <i aria-hidden className="block size-3 shrink-0 rounded-full bg-[#C35E9A] ring-2 ring-white/40" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-white">Otras ayudas solidarias</span>
            <span className="mt-0.5 block text-xs text-[#E9A0C0]">
              {toneladas(otras.toneladas)} en receptores · no suman a lo de arriba
            </span>
          </span>
          <span className="shrink-0 text-xs font-bold uppercase tracking-wide text-[#F7D8E7]">
            Ver
          </span>
        </button>
      )}

      {categorias.length > 0 && (
        <section>
          <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-[#22ABE2]">
            Qué recibió
          </h4>
          <ul className="mt-2 space-y-2.5">
            {categorias.map((c) => (
              <li key={c.nombre}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate">{c.nombre}</span>
                  <b className="shrink-0 tabular-nums">{toneladas(c.toneladas)}</b>
                </div>
                <div className="mt-1 h-[5px] overflow-hidden rounded-full bg-white/10">
                  <i
                    className="block h-full rounded-full"
                    style={{
                      width: `${(c.toneladas / maxCat) * 100}%`,
                      background: colorDeGrupo(c.nombre),
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(m.productos ?? []).length > 0 && (
        <section>
          <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-[#22ABE2]">
            Lo más entregado
          </h4>
          <ul className="mt-2 space-y-1 text-sm">
            {(m.productos ?? []).map((p) => (
              <li key={p.nombre} className="flex justify-between gap-3">
                <span className="truncate">{p.nombre}</span>
                <b className="shrink-0 tabular-nums">{toneladas(p.toneladas)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Texto seguro para el HTML del tooltip del mapa. */
function escapeHtml(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** «¿Cómo leer este mapa?», la primera vez que se entra. */
function ComoLeer({ onCerrar }: { onCerrar: () => void }) {
  return (
    // `py-4` + `max-h-full` + `overflow-y-auto`: en un celular bajito el cuadro es más
    // alto que el mapa. Centrado a secas, se cortaba por arriba (el título) y por abajo.
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center px-4 pb-4 pt-[4.75rem] md:py-4">
      <div
        role="dialog"
        aria-label="Cómo leer este mapa"
        className="pointer-events-auto relative max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-white p-5 text-[#123E5C] shadow-2xl sm:p-7"
      >
        <button
          type="button"
          onClick={onCerrar}
          aria-label="Cerrar"
          className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-[#35708F] hover:bg-[#EAF7FC]"
        >
          <X aria-hidden className="size-5" />
        </button>
        <h3 className="vc-rotulo pr-10 text-[1.6rem] text-[#0079C1]">¿Cómo leer este mapa?</h3>
        <p className="mt-3 text-base leading-7">
          El color de cada municipio refleja las toneladas aproximadas de ayuda recibidas. Los tonos
          oscuros indican una menor cantidad y los claros, una mayor.
        </p>
        <div className="mt-3 flex h-3 overflow-hidden rounded-full">
          {RAMPA.map((c) => (
            <i key={c} className="block flex-1" style={{ background: c }} />
          ))}
        </div>
        <div className="mt-1.5 flex justify-between text-sm text-[#35708F]">
          <span>Menor cantidad</span>
          <span>Mayor cantidad</span>
        </div>
        <ul className="mt-3 space-y-1.5 text-[15px] leading-6">
          <li className="flex items-center gap-2">
            <i
              className="block size-3 shrink-0 rounded-full"
              style={{ background: SIN_REGISTRO }}
            />
            Sin registro
          </li>
          <li className="flex items-start gap-2">
            <i
              className="mt-1.5 block size-3 shrink-0 rounded-full"
              style={{ background: COLOR_ORIGEN }}
            />
            Cali: centro de acopio
          </li>
          <li className="flex items-start gap-2">
            <i
              className="mt-1.5 block size-3 shrink-0 rounded-full"
              style={{ background: COLOR_PUNTO }}
            />
            Punto de distribución, en Cartago y Buenaventura
          </li>
        </ul>
        <p className="mt-3 text-base leading-7">
          De Cali sale una línea hacia cada municipio, con el total de toneladas aproximadas que ha
          recibido hasta ahora. Muestran hacia dónde fue la ayuda, no la ruta exacta.
        </p>
        <p className="mt-3 border-t border-[#123E5C]/15 pt-3 text-base leading-7">
          Toque un municipio para conocer qué recibió.
        </p>
      </div>
    </div>
  );
}
