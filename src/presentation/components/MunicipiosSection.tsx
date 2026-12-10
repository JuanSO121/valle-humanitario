/**
 * MunicipiosSection.tsx — "¿Cuánta ayuda recibió cada municipio?"
 * -----------------------------------------------------------------------
 * Tres bandas, como el resto de las piezas de la campaña: titular cyan,
 * rótulo azul y, sobre crema, pestañas para entregas municipales u Otras
 * ayudas humanitarias, con buscador y filtros por zona.
 *
 * POR QUÉ UN SELECTOR Y NO UNA GALERÍA DE FICHAS
 *
 * De cada municipio solo hay que mostrar el nombre, la zona y, al elegirlo,
 * sus toneladas. Una ficha grande por municipio gastaba 110 px de alto para
 * decir eso: 42 fichas eran más de 4.600 px en un teléfono, y quien buscaba
 * uno tenía que recorrerlas todas. Ahora cada municipio es un botón de una
 * línea (unos 1.100 px en el teléfono, a dos columnas, y menos de 500 px en escritorio) y el
 * detalle es UNO solo, que se abre justo debajo de la fila del botón tocado,
 * sin mandar a la persona a otra parte de la página.
 *
 * La zona se lee por el punto de color (el mismo de los filtros), así no
 * hace falta repetir «Zona Norte» 18 veces. El orden es alfabético y sin
 * posiciones: el ranking de «los que más recibieron» se fue.
 *
 * Un municipio sin despachos registrados lo dice, no muestra «0 t»: «el
 * Excel no registra» y «no recibió» no son la misma afirmación.
 *
 * LO QUE NO ES UN MUNICIPIO
 *
 * Municipios múltiples, otras ayudas y traslados, más los 42 municipios,
 * son el total despachado. Por eso van acá y no en secciones aparte: la
 * cuenta se cierra a la vista.
 * -----------------------------------------------------------------------
 */
import { useCentrarAlAbrir } from "@/hooks/use-centrar";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { useMunicipios, useOtras } from "@/application/hooks/useTablero";
import type { Municipio, OtrasResponse, Zona } from "@/domain/entities";
import { entero, toneladas } from "@/lib/formato";
import { normMunicipalityName } from "@/lib/municipalityName";
import { Banda, Cargando, SectionTitle } from "./storyPrimitives";

const ZONAS: Zona[] = ["Norte", "Centro", "Sur", "Pacífico"];

/** El color de cada zona: el mismo en el filtro y en el punto de cada botón. */
const COLOR_ZONA: Record<Zona, string> = {
  Norte: "#22ABE2",
  Centro: "#F2B705",
  Sur: "#5CC46B",
  Pacífico: "#B07BB8",
};

/** La franja azul con el rótulo de un bloque. */
function BandaRotulo({ children }: { children: ReactNode }) {
  return (
    <div className="bg-[#0079C1] px-4 py-5 sm:px-6 sm:py-6 md:px-10">
      <h3 className="vc-rotulo mx-auto max-w-6xl text-[clamp(1.5rem,3.6vw,2.5rem)] text-white">
        {children}
      </h3>
    </div>
  );
}

export function MunicipiosSection() {
  const { data, isPending } = useMunicipios();
  const { data: otrasData, isPending: otrasPending } = useOtras();
  if (isPending)
    return (
      <Cargando
        id="municipios"
        className="min-h-dvh bg-[#FBF8C6]"
        texto="Cargando los municipios…"
      />
    );
  if (!data || !data.disponible || data.municipios.length === 0) return null;
  return (
    <Contenido
      municipios={data.municipios}
      otras={otrasData?.disponible ? otrasData : null}
      otrasPending={otrasPending}
    />
  );
}

function Contenido({
  municipios,
  otras,
  otrasPending,
}: {
  municipios: Municipio[];
  otras: OtrasResponse | null;
  otrasPending: boolean;
}) {
  const [vista, setVista] = useState<"municipios" | "otras">("municipios");
  const [busqueda, setBusqueda] = useState("");
  const [zona, setZona] = useState<Zona | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);

  const ordenados = useMemo(
    () => [...municipios].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    [municipios],
  );

  const porZona = useMemo(() => {
    const cuenta = new Map<Zona, number>();
    for (const m of municipios) cuenta.set(m.zona, (cuenta.get(m.zona) ?? 0) + 1);
    return cuenta;
  }, [municipios]);

  const visibles = useMemo(() => {
    const q = normMunicipalityName(busqueda);
    return ordenados.filter(
      (m) =>
        (zona === null || m.zona === zona) &&
        (q === "" || normMunicipalityName(m.nombre).includes(q)),
    );
  }, [ordenados, busqueda, zona]);

  // Cuántas columnas tiene la rejilla ahora mismo: el detalle se inserta al
  // final de la FILA del botón tocado, y esa fila depende del ancho.
  const sinResultados = visibles.length === 0;
  const rejilla = useRef<HTMLUListElement>(null);
  const [columnas, setColumnas] = useState(1);
  useEffect(() => {
    const el = rejilla.current;
    if (!el) return;
    const medir = () => {
      const n = getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
      setColumnas(Math.max(1, n));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
    // La rejilla se desmonta cuando no hay resultados: hay que volver a medirla.
  }, [sinResultados]);

  // Si el filtro esconde el municipio abierto, el detalle se cierra solo.
  useEffect(() => {
    if (abierto !== null && !visibles.some((m) => m.id === abierto)) setAbierto(null);
  }, [visibles, abierto]);

  const filtros: { valor: Zona | null; etiqueta: string; cantidad: number }[] = [
    { valor: null, etiqueta: "Todas las zonas", cantidad: municipios.length },
    ...ZONAS.map((z) => ({ valor: z, etiqueta: z, cantidad: porZona.get(z) ?? 0 })),
  ];

  const idxAbierto = abierto === null ? -1 : visibles.findIndex((m) => m.id === abierto);
  const finDeFila =
    idxAbierto < 0
      ? -1
      : Math.min(visibles.length - 1, (Math.floor(idxAbierto / columnas) + 1) * columnas - 1);
  const seleccionado = idxAbierto < 0 ? null : (visibles[idxAbierto] ?? null);

  return (
    <section id="municipios" className="vc-seccion bg-[#FBF8C6]">
      <Banda tono="cyan" primera compact>
        <SectionTitle tono="cyan">
          {vista === "municipios"
            ? "¿Cuánta ayuda recibió cada municipio?"
            : "¿Dónde se registraron otras ayudas?"}
        </SectionTitle>
      </Banda>

      <BandaRotulo>
        {vista === "municipios" ? (
          <>Los <span className="vc-resaltado">{municipios.length} municipios</span></>
        ) : (
          <>
            Fundaciones, entidades y otros ·{" "}
            <span className="vc-resaltado">no suman a las entregas municipales</span>
          </>
        )}
      </BandaRotulo>

      <Banda tono="crema" compact>
        {/* Filtros, buscador y contador en un mismo panel: flotando sobre el
            fondo se leían como tres elementos sin relación. */}
        <div>
          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-[#123E5C]/10 sm:p-5">
            <div role="group" aria-label="Ver tipo de ayuda" className="mb-4 flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={vista === "municipios"}
                onClick={() => setVista("municipios")}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0079C1] ${vista === "municipios" ? "bg-[#0079C1] text-white shadow-md" : "bg-[#EAF7FC] text-[#35708F] hover:bg-[#DDF0FA]"}`}
              >
                Entregas municipales
                <span className={`rounded-full px-2 py-0.5 text-xs ${vista === "municipios" ? "bg-[#005F99] text-white" : "bg-white text-[#0079C1]"}`}>
                  {municipios.length}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={vista === "otras"}
                onClick={() => { setVista("otras"); setAbierto(null); }}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C35E9A] ${vista === "otras" ? "bg-[#C35E9A] text-white shadow-md" : "bg-[#FFF0F6] text-[#743454] hover:bg-[#FBE5EF]"}`}
              >
                <i aria-hidden className={`size-2.5 rounded-full ${vista === "otras" ? "bg-white" : "bg-[#C35E9A]"}`} />
                Otras ayudas humanitarias
                {otras && (
                  <span className={`rounded-full px-2 py-0.5 text-xs ${vista === "otras" ? "bg-[#A94D80] text-white" : "bg-white text-[#743454]"}`}>
                    {toneladas(otras.toneladas)}
                  </span>
                )}
              </button>
            </div>

            {vista === "municipios" && <>
            <div
              role="group"
              aria-label="Filtrar por zona"
              className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0 [&::-webkit-scrollbar]:hidden"
            >
              {filtros.map((f) => {
                const activo = zona === f.valor;
                return (
                  <button
                    key={f.etiqueta}
                    type="button"
                    onClick={() => setZona(activo ? null : f.valor)}
                    aria-pressed={activo}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 py-2 text-base font-semibold transition duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0079C1] ${
                      activo
                        ? "bg-[#0079C1] text-white shadow-md"
                        : "bg-[#EAF7FC] text-[#35708F] hover:bg-[#DDF0FA] hover:text-[#0079C1]"
                    }`}
                  >
                    {f.valor && (
                      <i
                        aria-hidden
                        className="block size-2.5 rounded-full ring-2 ring-white/70"
                        style={{ background: COLOR_ZONA[f.valor] }}
                      />
                    )}
                    {f.etiqueta}
                    <span
                      className={`rounded-full px-2 py-0.5 text-sm font-bold ${
                        activo ? "bg-[#005F99] text-white" : "bg-white text-[#0079C1]"
                      }`}
                    >
                      {f.cantidad}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
              <label className="relative block min-w-0 flex-1">
                <span className="sr-only">Buscar municipio</span>
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-[#8FAABC]"
                />
                {/* 16 px o más: por debajo, iOS hace zoom al enfocar el campo. */}
                <input
                  type="search"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar municipio…"
                  className="min-h-11 w-full rounded-lg border-2 border-transparent bg-[#F2FAFD] py-3 pl-11 pr-4 text-base text-[#123E5C] outline-none transition placeholder:text-[#587890] focus:border-[#0079C1]"
                />
              </label>
              <p
                className="shrink-0 text-base font-semibold text-[#35708F] sm:text-right"
                aria-live="polite"
              >
                {visibles.length === municipios.length
                  ? ""
                  : `${visibles.length} de ${municipios.length} municipios`}
              </p>
            </div>
            </>}
          </div>

          {vista === "municipios" ? (visibles.length === 0 ? (
            <p className="mt-6 rounded-lg border-2 border-dashed border-[#0079C1]/40 bg-white/60 p-10 text-center text-base text-[#35708F]">
              Ningún municipio coincide. Pruebe con otro nombre o quite el filtro de zona.
            </p>
          ) : (
            <ul
              ref={rejilla}
              className="mt-4 grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,9.75rem),1fr))]"
            >
              {visibles.flatMap((m, i) => {
                const fila = [
                  <Boton
                    key={m.id}
                    municipio={m}
                    activo={abierto === m.id}
                    onToggle={setAbierto}
                  />,
                ];
                if (i === finDeFila && seleccionado) {
                  fila.push(
                    <Detalle
                      key={`detalle-${seleccionado.id}`}
                      municipio={seleccionado}
                      onCerrar={() => setAbierto(null)}
                    />,
                  );
                }
                return fila;
              })}
            </ul>
          )) : (
            <OtrasPorMunicipio municipios={municipios} otras={otras} isPending={otrasPending} />
          )}
        </div>
      </Banda>
    </section>
  );
}

/**
 * El botón de un municipio: una línea, el punto de su zona y el nombre.
 * `memo` y un `onToggle` estable: al abrir uno, los otros 41 no se vuelven
 * a dibujar.
 */
const Boton = memo(function Boton({
  municipio: m,
  activo,
  onToggle,
}: {
  municipio: Municipio;
  activo: boolean;
  onToggle: (updater: (actual: string | null) => string | null) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onToggle((a) => (a === m.id ? null : m.id))}
        aria-pressed={activo}
        aria-label={`${m.nombre}, zona ${m.zona}`}
        className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-semibold ring-1 transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0079C1] ${
          activo
            ? "bg-[#0079C1] text-white ring-[#0079C1]"
            : m.atendido
              ? "bg-white text-[#123E5C] ring-[#123E5C]/10 hover:bg-[#EAF7FC] hover:ring-[#0079C1]/40"
              : "bg-[#EAF7FC] text-[#587890] ring-[#123E5C]/10 hover:ring-[#0079C1]/40"
        }`}
      >
        <i
          aria-hidden
          className="block size-2.5 shrink-0 rounded-full ring-2 ring-white/70"
          style={{ background: COLOR_ZONA[m.zona] }}
        />
        <span className="line-clamp-2 min-w-0 break-words leading-tight">{m.nombre}</span>
      </button>
    </li>
  );
});

/** El detalle del municipio elegido, a todo el ancho, bajo su fila (escritorio). */
function Detalle({ municipio: m, onCerrar }: { municipio: Municipio; onCerrar: () => void }) {
  const ref = useRef<HTMLLIElement>(null);

  // El detalle se trae a la vista, centrado y con desplazamiento suave.
  useCentrarAlAbrir(ref, m.id);

  return (
    <li ref={ref} className="vc-aparece col-span-full">
      <TarjetaDetalle municipio={m} onCerrar={onCerrar} />
    </li>
  );
}

function TarjetaDetalle({
  municipio: m,
  onCerrar,
}: {
  municipio: Municipio;
  onCerrar: () => void;
}) {
  return (
    <>
      <div className="relative rounded-lg bg-[#123E5C] px-5 py-5 sm:px-6">
        <button
          type="button"
          onClick={onCerrar}
          aria-label="Cerrar detalle"
          className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-[#C9E4F2] hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
        >
          <X aria-hidden className="size-5" />
        </button>
        <p className="text-[13px] font-extrabold uppercase tracking-[0.18em] text-[#FFD400]">
          Zona {m.zona}
        </p>
        <h4 className="vc-titular mt-1 pr-10 text-[clamp(1.5rem,3.4vw,2.2rem)] leading-tight text-[#FBF8C6]">
          {m.nombre}
        </h4>
        {m.atendido ? (
          <>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <b className="text-[clamp(1.9rem,4vw,2.9rem)] font-extrabold leading-none tabular-nums text-[#FBF8C6]">
                {toneladas(m.toneladas)}
              </b>
              <span className="text-base text-[#C9E4F2]">toneladas aproximadas</span>
            </div>
          </>
        ) : (
          <p className="mt-3 text-base text-[#C9E4F2]">
            No hay entregas registradas en este municipio.
          </p>
        )}
      </div>
    </>
  );
}

/**
 * Desglose de Otras ayudas por municipio del receptor.
 * Sin código DANE queda en «Sin municipio identificado» (antes «OTROS»).
 */
type OtrasMunicipio = NonNullable<OtrasResponse["porMunicipio"]>[number] & {
  zona: Zona;
};

function OtrasPorMunicipio({
  municipios,
  otras,
  isPending,
}: {
  municipios: Municipio[];
  otras: OtrasResponse | null;
  isPending: boolean;
}) {
  const [zona, setZona] = useState<Zona | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [mostrarSinMunicipio, setMostrarSinMunicipio] = useState(false);
  const sinMunicipioRef = useRef<HTMLDivElement>(null);
  const rejilla = useRef<HTMLUListElement>(null);
  const [columnas, setColumnas] = useState(1);

  const porDane = useMemo(() => new Map(municipios.map((m) => [m.codigoDane, m])), [municipios]);
  const porMunicipio = useMemo<OtrasMunicipio[]>(
    () =>
      (otras?.porMunicipio ?? []).flatMap((grupo) => {
        if (!grupo.codigoDane) return [];
        const municipio = porDane.get(grupo.codigoDane);
        if (!municipio) return [];
        return [{ ...grupo, nombre: municipio.nombre, zona: municipio.zona }];
      }),
    [otras, porDane],
  );
  const sinMunicipio = (otras?.porMunicipio ?? []).find((grupo) => !grupo.codigoDane) ?? null;
  const conteoZonas = useMemo(() => {
    const conteo = new Map<Zona, number>();
    for (const grupo of porMunicipio) conteo.set(grupo.zona, (conteo.get(grupo.zona) ?? 0) + 1);
    return conteo;
  }, [porMunicipio]);
  const q = normMunicipalityName(busqueda);
  const visibles = useMemo(
    () =>
      porMunicipio.filter(
        (grupo) =>
          (zona === null || grupo.zona === zona) &&
          (q === "" || normMunicipalityName(grupo.nombre).includes(q)),
      ),
    [porMunicipio, zona, q],
  );

  const sinResultados = visibles.length === 0;
  useEffect(() => {
    const el = rejilla.current;
    if (!el) return;
    const medir = () => {
      const n = getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
      setColumnas(Math.max(1, n));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sinResultados]);

  useEffect(() => {
    if (seleccion && !visibles.some((grupo) => grupo.codigoDane === seleccion)) setSeleccion(null);
  }, [seleccion, visibles]);

  useCentrarAlAbrir(sinMunicipioRef, mostrarSinMunicipio ? "sin-municipio" : "");

  if (isPending && !otras) {
    return <Cargando className="min-h-40" texto="Cargando otras ayudas…" />;
  }
  if (!otras) {
    return (
      <p className="mt-4 rounded-lg border-2 border-dashed border-[#C35E9A]/40 bg-white/70 p-8 text-center text-base text-[#743454]">
        No fue posible cargar el detalle de Otras ayudas.
      </p>
    );
  }

  const zonas: { valor: Zona | null; etiqueta: string; cantidad: number }[] = [
    { valor: null, etiqueta: "Todas las zonas", cantidad: porMunicipio.length },
    ...ZONAS.map((z) => ({ valor: z, etiqueta: z, cantidad: conteoZonas.get(z) ?? 0 })),
  ];

  const idxAbierto = seleccion === null ? -1 : visibles.findIndex((g) => g.codigoDane === seleccion);
  const finDeFila =
    idxAbierto < 0
      ? -1
      : Math.min(visibles.length - 1, (Math.floor(idxAbierto / columnas) + 1) * columnas - 1);
  const elegido = idxAbierto < 0 ? null : (visibles[idxAbierto] ?? null);
  const hayFiltro = zona !== null || q !== "";

  return (
    <div className="mt-4">
      {/* Resumen sin repetir el título de la sección: solo la cifra y el aviso. */}
      <div className="flex flex-col gap-3 rounded-2xl bg-[#123E5C] px-5 py-4 text-white sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="max-w-2xl text-sm leading-6 text-[#D8EAF3]">
          Toneladas a fundaciones, organizaciones, entidades y otros departamentos.{" "}
          <span className="font-semibold text-[#FBF8C6]">
            No se suman a las entregas municipales del mapa ni de la pestaña de al lado.
          </span>
        </p>
        <div className="shrink-0 sm:text-right">
          <b className="block text-3xl font-extrabold leading-none tabular-nums text-[#FBF8C6]">
            {toneladas(otras.toneladas)}
          </b>
          <span className="mt-1 block text-sm text-[#C9E4F2]">toneladas aproximadas</span>
        </div>
      </div>

      <div className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-[#123E5C]/10 sm:p-5">
        <div
          role="group"
          aria-label="Filtrar otras ayudas por zona"
          className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0 [&::-webkit-scrollbar]:hidden"
        >
          {zonas.map((f) => {
            const activo = zona === f.valor;
            return (
              <button
                key={f.etiqueta}
                type="button"
                onClick={() => setZona(activo ? null : f.valor)}
                aria-pressed={activo}
                className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C35E9A] ${activo ? "bg-[#C35E9A] text-white shadow-md" : "bg-[#FFF0F6] text-[#743454] hover:bg-[#FBE5EF]"}`}
              >
                {f.valor && (
                  <i
                    aria-hidden
                    className="block size-2.5 rounded-full ring-2 ring-white/70"
                    style={{ background: COLOR_ZONA[f.valor] }}
                  />
                )}
                {f.etiqueta}
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold ${activo ? "bg-[#A94D80] text-white" : "bg-white text-[#743454]"}`}
                >
                  {f.cantidad}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">Buscar municipio del receptor</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-[#8FAABC]"
            />
            <input
              type="search"
              value={busqueda}
              onChange={(event) => setBusqueda(event.target.value)}
              placeholder="Buscar municipio del receptor…"
              className="min-h-11 w-full rounded-lg border-2 border-transparent bg-[#F2FAFD] py-3 pl-11 pr-4 text-base text-[#123E5C] outline-none transition placeholder:text-[#587890] focus:border-[#C35E9A]"
            />
          </label>
          <p className="shrink-0 text-sm font-semibold text-[#743454] sm:text-right" aria-live="polite">
            {visibles.length === porMunicipio.length
              ? ""
              : `${visibles.length} de ${porMunicipio.length} municipios`}
          </p>
        </div>
      </div>

      {visibles.length === 0 ? (
        <p className="mt-4 rounded-lg border-2 border-dashed border-[#C35E9A]/40 bg-white/60 p-8 text-center text-base text-[#743454]">
          {hayFiltro
            ? "Ningún municipio coincide con la búsqueda o la zona elegida."
            : porMunicipio.length === 0
              ? "Aún no hay otras ayudas con un municipio identificado."
              : "Ningún municipio coincide."}
        </p>
      ) : (
        <ul
          ref={rejilla}
          className="mt-4 grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,12rem),1fr))]"
        >
          {visibles.flatMap((grupo, i) => {
            const activo = seleccion === grupo.codigoDane;
            const fila = [
              <li key={grupo.codigoDane}>
                <button
                  type="button"
                  onClick={() =>
                    setSeleccion((actual) =>
                      actual === grupo.codigoDane ? null : grupo.codigoDane,
                    )
                  }
                  aria-pressed={activo}
                  className={`flex min-h-12 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-semibold ring-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C35E9A] ${activo ? "bg-[#C35E9A] text-white ring-[#C35E9A]" : "bg-white text-[#123E5C] ring-[#123E5C]/10 hover:bg-[#FFF0F6] hover:ring-[#C35E9A]/50"}`}
                >
                  <i
                    aria-hidden
                    className="block size-2.5 shrink-0 rounded-full ring-2 ring-white/70"
                    style={{ background: COLOR_ZONA[grupo.zona] }}
                  />
                  <span className="min-w-0 flex-1 break-words leading-tight">{grupo.nombre}</span>
                  <b className="shrink-0 tabular-nums">{toneladas(grupo.toneladas)}</b>
                </button>
              </li>,
            ];
            if (i === finDeFila && elegido) {
              fila.push(
                <DetalleOtrasMunicipio
                  key={`detalle-${elegido.codigoDane}`}
                  grupo={elegido}
                  onCerrar={() => setSeleccion(null)}
                />,
              );
            }
            return fila;
          })}
        </ul>
      )}

      {sinMunicipio && sinMunicipio.toneladas > 0 && (
        <div className="mt-4 rounded-xl border border-[#E8B5CC] bg-[#FFF4F8] p-4 text-[#743454] sm:px-5">
          <button
            type="button"
            aria-expanded={mostrarSinMunicipio}
            aria-controls="detalle-otras-sin-municipio"
            onClick={() => setMostrarSinMunicipio((abierto) => !abierto)}
            className="flex min-h-11 w-full items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C35E9A]"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold sm:text-xl">
                Sin municipio identificado
              </span>
              <span className="mt-0.5 block text-xs text-[#8A536C]">
                Receptores sin ubicación municipal en el registro
              </span>
            </span>
            <b className="shrink-0 text-xl font-extrabold tabular-nums">
              {toneladas(sinMunicipio.toneladas)}
            </b>
            <span className="shrink-0 text-sm underline underline-offset-2">
              {mostrarSinMunicipio ? "Ocultar" : "Ver"}
            </span>
          </button>
          {mostrarSinMunicipio && (
            <div
              id="detalle-otras-sin-municipio"
              ref={sinMunicipioRef}
              className="vc-aparece mt-3 border-t border-[#E8B5CC] pt-3"
            >
              <ul className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr))]">
                {sinMunicipio.destinos.map((destino) => (
                  <li
                    key={`${destino.nombre}-${destino.grupo ?? ""}`}
                    className="flex min-h-11 items-baseline justify-between gap-3 rounded-md bg-white/70 px-3 py-2 text-sm ring-1 ring-[#E8B5CC]/70"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold leading-snug">{destino.nombre}</span>
                      {destino.grupo &&
                        destino.grupo !== "Sin identificar" &&
                        destino.grupo !== "Sin grupo" && (
                          <span className="mt-0.5 block text-xs text-[#8A536C]">{destino.grupo}</span>
                        )}
                    </span>
                    <b className="shrink-0 tabular-nums">{toneladas(destino.toneladas)}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Quita el prefijo «Cali – » / «Municipio – » del nombre del receptor cuando
 * el detalle ya dice el municipio: si no, la lista se lee como «Cali – Defensa
 * Civil» bajo el título «Santiago de Cali».
 */
function nombreReceptorSinMunicipio(destino: string, municipio: string): string {
  const aliases = [municipio, ...NAME_ALIASES_FOR(municipio)];
  for (const alias of aliases) {
    const re = new RegExp(
      `^${escapeRegExp(alias)}\\s*[–—\\-:]\\s*`,
      "i",
    );
    const limpio = destino.replace(re, "").trim();
    if (limpio && limpio !== destino) return limpio;
  }
  return destino;
}

function NAME_ALIASES_FOR(municipio: string): string[] {
  const n = normMunicipalityName(municipio);
  if (n === normMunicipalityName("Santiago de Cali") || n === normMunicipalityName("Cali")) {
    return ["Cali", "Santiago de Cali"];
  }
  if (n === normMunicipalityName("Guadalajara de Buga") || n === normMunicipalityName("Buga")) {
    return ["Buga", "Guadalajara de Buga"];
  }
  return [];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function DetalleOtrasMunicipio({
  grupo,
  onCerrar,
}: {
  grupo: OtrasMunicipio;
  onCerrar: () => void;
}) {
  const detalleRef = useRef<HTMLLIElement>(null);
  useCentrarAlAbrir(detalleRef, grupo.codigoDane ?? "");

  const receptores = useMemo(
    () =>
      [...grupo.destinos]
        .sort((a, b) => b.toneladas - a.toneladas)
        .map((destino) => ({
          ...destino,
          etiqueta: nombreReceptorSinMunicipio(destino.nombre, grupo.nombre),
        })),
    [grupo.destinos, grupo.nombre],
  );

  return (
    <li
      ref={detalleRef}
      className="vc-aparece col-span-full"
      aria-label={`Otras ayudas con receptor en ${grupo.nombre}`}
    >
      <div className="relative rounded-lg bg-[#123E5C] px-4 py-4 sm:px-5 sm:py-5">
        <button
          type="button"
          onClick={onCerrar}
          aria-label="Cerrar detalle"
          className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-[#C9E4F2] hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
        >
          <X aria-hidden className="size-5" />
        </button>

        {/* Cabecera en dos columnas: título a la izquierda, cifra a la derecha. */}
        <div className="flex flex-col gap-3 pr-10 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
          <div className="min-w-0">
            <p className="text-[12px] font-extrabold uppercase tracking-[0.18em] text-[#E9A0C0]">
              Otras ayudas · Zona {grupo.zona}
            </p>
            <h4 className="vc-titular mt-1 text-[clamp(1.35rem,2.8vw,1.9rem)] leading-tight text-[#FBF8C6]">
              {grupo.nombre}
            </h4>
            <p className="mt-2 text-sm leading-5 text-[#C9E4F2]">
              {receptores.length}{" "}
              {receptores.length === 1 ? "receptor" : "receptores"} en este municipio.{" "}
              <span className="font-semibold text-[#FBF8C6]">No suman al total oficial.</span>
            </p>
          </div>
          <div className="shrink-0 sm:text-right">
            <b className="block text-[clamp(1.75rem,3.5vw,2.4rem)] font-extrabold leading-none tabular-nums text-[#FBF8C6]">
              {toneladas(grupo.toneladas)}
            </b>
            <span className="mt-1 block text-xs text-[#C9E4F2]">toneladas aprox.</span>
          </div>
        </div>

        {receptores.length > 0 && (
          <ul className="mt-4 grid gap-2 border-t border-white/10 pt-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr))]">
            {receptores.map((destino) => (
              <li
                key={`${destino.nombre}-${destino.grupo ?? ""}`}
                className="flex min-h-12 items-baseline justify-between gap-3 rounded-md bg-white/[0.06] px-3 py-2.5 text-sm ring-1 ring-white/10"
              >
                <span className="min-w-0">
                  <span className="block font-semibold leading-snug text-white">
                    {destino.etiqueta}
                  </span>
                  {destino.grupo &&
                    destino.grupo !== "Sin identificar" &&
                    destino.grupo !== "Sin grupo" && (
                      <span className="mt-0.5 block text-xs leading-snug text-[#A8CFE2]">
                        {destino.grupo}
                      </span>
                    )}
                </span>
                <b className="shrink-0 tabular-nums text-[#FBF8C6]">
                  {toneladas(destino.toneladas)}
                </b>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
