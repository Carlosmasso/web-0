import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { track } from "../config/analytics";
import { encodeConfig, encodeContent } from "../config/encode";
import { normalizeConfigWithGuardrails } from "../config/guardrails";
import { isStudio, STUDIO_QUERY } from "../config/mode";
import { deepMerge, setIn } from "../config/patch";
import { DEFAULT_CONFIG, SECTION_ORDER } from "../config/schema";
import { DEFAULT_CONTENT } from "../content/defaults";
import {
  contenidoDeSector,
  esContenidoDeDemostracion as esDemo,
  mezclarContenido,
} from "../content/sectores";
import { ErrorBoundary } from "../ErrorBoundary";
import { Icon } from "../preview/Icon";
import { getAesthetic } from "../registry/aesthetics";
import { getTypePairing } from "../registry/fonts";
import { getPreset } from "../registry/presets";
import { safePalette } from "../theme/color";
import { randomConfig } from "../theme/randomize";
import { ContactModal } from "./ContactModal";
import { ContentForm } from "./ContentForm";
import { openIncomingDesign } from "./incoming";
import { PreviewFrame } from "./PreviewFrame";
import { ProjectMenu } from "./ProjectMenu";
import {
  createProject,
  deleteProject,
  ensureSeeded,
  freeName,
  listProjects,
  MAX_VERSIONS,
  readProject,
  renameProject,
  runContentMigrations,
  setActiveId,
  writeProject,
} from "./projects";
import { Sidebar } from "./Sidebar";
import { isTourDone, markTourDone, Tour, TOUR_STEPS } from "./Tour";
import { useHistory } from "./useHistory";

// Cómo se llama lo primero que se guarda, según quién mire. El cliente tiene
// UNA web con versiones; tú tienes un proyecto por cliente.
const FIRST_NAME = isStudio ? "Proyecto 1" : "Mi web";

// "Quiero esta web" se enciende (borde aurora, ver `.is-aurora` en shell.css)
// cuando el cliente ya ha jugado: tras estos cambios de diseño o de contenido en
// la visita. Antes, un brillo girando en la esquina distrae mientras se diseña;
// después, señala el siguiente paso. Misma idea que la cinta de las demos.
const CAMBIOS_PARA_AURORA = 4;

// "Qué es Maketa" vive en app.html, fuera de #root, para que esté en el HTML
// inicial. En el móvil el lienzo y la hoja la taparían, así que se repite al
// final de la hoja (el CSS enseña una copia u otra según el ancho). Se copia de
// la página para no tener dos textos que mantener; los títulos bajan un nivel
// porque el h1 de la página es el de la copia original.
const QUE_ES =
  typeof document === "undefined"
    ? ""
    : (document.getElementById("que-es")?.innerHTML ?? "")
        .replace(/<(\/?)h2\b/g, "<$1h3")
        .replace(/<(\/?)h1\b/g, "<$1h2");

// El logo de la landing, enlazado a la portada. Va arriba del panel en
// escritorio y al principio de la barra del lienzo en tableta y móvil, donde el
// panel es una hoja inferior y su cabecera no se ve.
function HomeLink({ className, size }) {
  return (
    <a className={className} href="/" aria-label="Maketa: volver a la portada">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#3b53d6" />
        <rect x="7" y="6.5" width="18" height="19" rx="2.5" fill="none" stroke="#fff" strokeWidth="2" />
        <rect x="10" y="9.5" width="12" height="4" rx="1" fill="#fff" />
        <rect x="10" y="16" width="5.5" height="6.5" rx="1" fill="#fff" />
        <rect x="17.5" y="16" width="4.5" height="6.5" rx="1" fill="#fff" opacity="0.5" />
      </svg>
    </a>
  );
}

export function App() {
  // Todo el mundo trabaja sobre el registro: tú con varios proyectos, el
  // cliente con las versiones de su web. Un `?c=` en la URL se resuelve contra
  // lo guardado antes de arrancar (ver `openIncomingDesign`).
  const [projectId, setProjectId] = useState(() => {
    const seeded = ensureSeeded(FIRST_NAME);
    // Después de sembrar, para que alcance también a lo recién migrado de las
    // claves antiguas; antes de leer el contenido, unas líneas más abajo.
    runContentMigrations();
    return openIncomingDesign(
      new URLSearchParams(window.location.search).get("c"),
      seeded,
    );
  });
  const [registryTick, bumpRegistry] = useReducer((n) => n + 1, 0);

  const {
    state: raw,
    set: setRaw,
    reset: resetHistory,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useHistory(() => readProject(projectId).config);
  const [content, setContent] = useState(() => readProject(projectId).content);
  const [mode, setMode] = useState("design");
  // El panel de diseño va en tres pasos (ver Sidebar). El paso vive aquí porque
  // el tour necesita llevar al usuario de uno a otro mientras explica.
  const [designStep, setDesignStep] = useState("start");
  const [device, setDevice] = useState("desktop");
  const [zipping, setZipping] = useState(false);
  const [showContact, setShowContact] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [aurora, setAurora] = useState(false);
  // ---- la hoja del panel en móvil ----
  //
  // En móvil el lienzo manda: ocupa la parte de arriba y no se mueve, y el
  // panel vive en una hoja que sube y baja. Arranca asomada, con los pasos y
  // los primeros presets a la vista, para que el primer gesto ya cambie algo
  // que se ve. Antes esto se apilaba y la web quedaba bajo el pliegue: nadie
  // llegaba a ver cambiar nada, que es lo único que vende el producto.
  const [hoja, setHoja] = useState("peek");
  const hojaRef = useRef(null);
  const arrastradoRef = useRef(false);
  const [copied, setCopied] = useState(null);
  // El guardado puede fallar de verdad: `localStorage` tiene cuota y las fotos
  // subidas van dentro del contenido. Callarlo dejaría al usuario tocando cosas
  // que ya no se guardan.
  const [saveFailed, setSaveFailed] = useState(false);
  const copiedTimer = useRef(null);
  const frameRef = useRef(null);

  const projects = useMemo(() => listProjects(), [projectId, registryTick]);
  const active = projects.find((p) => p.id === projectId);
  // El selector solo aparece cuando hay algo entre lo que elegir: con una sola
  // versión, el cliente ve la marca de siempre y ningún concepto nuevo.
  // const showPicker = isStudio || projects.length > 1
  const atVersionCap = !isStudio && projects.length >= MAX_VERSIONS;

  // El panel edita la configuración CRUDA, pero muestra y envía la NORMALIZADA.
  // Así el usuario ve al instante lo que los guardarraíles han corregido, en vez
  // de que su elección se revierta en silencio al llegar al lienzo.
  const { config, violations } = useMemo(
    () => normalizeConfigWithGuardrails(raw),
    [raw],
  );

  const encoded = useMemo(() => encodeConfig(config), [config]);

  useEffect(() => {
    setSaveFailed(!writeProject(projectId, { config: raw, content }));
    const url = new URL(window.location.href);
    url.searchParams.set("c", encoded);
    window.history.replaceState(null, "", url);
  }, [raw, content, encoded, projectId]);

  useEffect(
    () => () => {
      clearTimeout(copiedTimer.current);
      clearTimeout(focusTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!isStudio) track("configurator_opened");
  }, []);

  // Cuenta los cambios comparando con el estado anterior (y no las veces que
  // corre el efecto, que en desarrollo React lanza dos veces al montar).
  const cambiosRef = useRef({ raw, content, n: 0 });
  useEffect(() => {
    const prev = cambiosRef.current;
    if (aurora || (prev.raw === raw && prev.content === content)) return;
    const n = prev.n + 1;
    cambiosRef.current = { raw, content, n };
    if (n >= CAMBIOS_PARA_AURORA) {
      setAurora(true);
      if (!isStudio) track("cta_highlighted");
    }
  }, [raw, content, aurora]);

  // Tour de bienvenida: la primera vez que se abre (en cualquier modo), tras un
  // respiro para que el preview haya cargado. Una vez visto, no vuelve solo;
  // el botón "¿Cómo funciona?" o `?tour` lo relanzan.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("tour")) {
      setShowTour(true);
      return undefined;
    }
    if (isTourDone()) return undefined;
    const t = setTimeout(() => setShowTour(true), 700);
    return () => clearTimeout(t);
  }, []);

  // Abrir el tour pasea por los tres pasos; al cerrarlo se devuelve al usuario
  // donde estaba, que puede haber lanzado la ayuda a mitad de un ajuste.
  const stepBeforeTour = useRef("start");
  const modeBeforeTour = useRef("design");

  const openTour = useCallback(() => {
    stepBeforeTour.current = designStep;
    modeBeforeTour.current = mode;
    setMode("design");
    setShowTour(true);
  }, [designStep, mode]);

  const closeTour = useCallback(() => {
    setShowTour(false);
    markTourDone();
    setDesignStep(stepBeforeTour.current);
    setMode(modeBeforeTour.current);
  }, []);

  // Deshacer / rehacer con teclado. Solo sobre el diseño: si el foco está en un
  // campo de texto, se cede el atajo al deshacer nativo del propio campo.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const t = e.target;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // Los ejemplos de la landing enlazan con `?sector=<preset>`: quien toca "la
  // clínica" llega a la clínica, no al ejemplo neutro. Se aplica una sola vez y
  // con la misma regla que el panel: el contenido solo cambia si sigue siendo
  // el de demostración. Luego se quita de la URL para que recargar no lo repita.
  useEffect(() => {
    const url = new URL(window.location.href);
    const preset = getPreset(url.searchParams.get("sector") ?? "");
    if (!preset) return;
    applyPreset(preset);
    url.searchParams.delete("sector");
    window.history.replaceState(null, "", url);
    // Solo al arrancar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- edición ---- */

  const set = useCallback(
    (path, value) => setRaw((prev) => setIn(prev, path, value)),
    [],
  );
  const merge = useCallback(
    (patch) => setRaw((prev) => deepMerge(prev, patch)),
    [],
  );

  /**
   * Aplica un punto de partida y, si el preset es de sector, también su
   * contenido.
   *
   * La regla es la que importa: **el contenido solo se pisa si sigue siendo el
   * de demostración**. En cuanto alguien ha escrito una línea suya, el preset
   * cambia el diseño y no toca ni una palabra; perder el texto que acabas de
   * escribir por probar otro estilo sería imperdonable.
   */
  const applyPreset = useCallback(
    (preset) => {
      setRaw(structuredClone(preset.config));
      const delSector = contenidoDeSector(preset.id);
      if (delSector) {
        setContent((actual) =>
          esDemo(actual, DEFAULT_CONTENT)
            ? mezclarContenido(DEFAULT_CONTENT, delSector)
            : actual,
        );
      }
      if (!isStudio) track("preset_applied", { preset: preset.id });
    },
    [setContent],
  );

  const applyType = useCallback(
    (id) =>
      merge({ typography: getTypePairing(id).values, meta: { typeId: id } }),
    [merge],
  );

  /** MÓDULO 4.2 en acción: el usuario solo elige el color de marca. */
  const setBrandColor = useCallback(
    (hex, nextMode) => {
      const scheme =
        nextMode ?? (raw?.meta?.mode === "dark" ? "dark" : "light");
      merge({ palette: safePalette(hex, { scheme }), meta: { mode: scheme } });
    },
    [merge, raw],
  );

  /**
   * Fondo claro ⇄ oscuro. Ir y volver deja la paleta EXACTAMENTE como estaba:
   * recalcularla desde el primario no basta, porque el primario sale aclarado
   * del modo oscuro y la paleta del preset (neutros, secundario) se perdía.
   * Si entretanto se ha tocado la paleta, se recalcula como siempre.
   */
  const modeSwap = useRef(null);
  const toggleMode = useCallback(() => {
    const next = raw?.meta?.mode === "dark" ? "light" : "dark";
    const swap = modeSwap.current;
    const untouched =
      swap &&
      Object.entries(swap.applied).every(([k, v]) => raw.palette[k] === v);
    if (untouched) {
      modeSwap.current = null;
      merge({ palette: swap.before, meta: { mode: next } });
      return;
    }
    const applied = safePalette(raw.palette.primary, { scheme: next });
    modeSwap.current = { before: raw.palette, applied };
    merge({ palette: applied, meta: { mode: next } });
  }, [merge, raw]);

  const surprise = useCallback(() => setRaw(randomConfig()), []);

  const openContact = useCallback(() => {
    setShowContact(true);
    // `aurora`: si el botón ya estaba encendido, para ver si encenderlo ayuda.
    if (!isStudio) track("contact_opened", { aurora });
  }, [aurora]);

  /** Cambia solo el acabado, conservando paleta, tipografía y estructura. */
  const switchAesthetic = useCallback(
    (id) => {
      const { patch } = getAesthetic(id);
      merge({ aesthetic: id, ...patch, meta: { aestheticId: id } });
    },
    [merge],
  );

  /* ---- secciones: visibilidad y orden ---- */

  const toggleSection = useCallback((type) => {
    if (type === "hero") return;
    setRaw((prev) => {
      const order = prev.sectionOrder?.length
        ? prev.sectionOrder
        : SECTION_ORDER;
      // Al volver, cada sección entra en su sitio natural (el de SECTION_ORDER)
      // y no al final: "Dónde estamos" debajo de la llamada a la acción
      // quedaría colgando junto al pie.
      const natural = SECTION_ORDER.indexOf(type);
      const before = order.findIndex(
        (t) => SECTION_ORDER.indexOf(t) > natural,
      );
      const next = order.includes(type)
        ? order.filter((t) => t !== type)
        : before === -1
          ? [...order, type]
          : [...order.slice(0, before), type, ...order.slice(before)];
      return setIn(prev, "sectionOrder", next);
    });
  }, []);

  const moveSection = useCallback((type, dir) => {
    setRaw((prev) => {
      const order = [
        ...(prev.sectionOrder?.length ? prev.sectionOrder : SECTION_ORDER),
      ];
      const i = order.indexOf(type);
      const j = i + dir;
      // el hero (índice 0) no se cruza
      if (i < 1 || j < 1 || j >= order.length) return prev;
      [order[i], order[j]] = [order[j], order[i]];
      return setIn(prev, "sectionOrder", order);
    });
  }, []);

  /* ---- proyectos (solo estudio) ---- */

  const switchProject = useCallback(
    (id) => {
      const p = readProject(id);
      setActiveId(id);
      setProjectId(id);
      resetHistory(p.config);
      setContent(p.content);
    },
    [resetHistory],
  );

  const newProject = useCallback(() => {
    const id = createProject(
      isStudio
        ? `Proyecto ${listProjects().length + 1}`
        : freeName("Versión", 2),
      {
        config: structuredClone(DEFAULT_CONFIG),
        // "En blanco" es el DISEÑO, no los textos: de cara al cliente, perder el
        // nombre del negocio y los enlaces del menú por probar otra idea sería
        // una trampa. En estudio sí arranca todo limpio — ahí un proyecto nuevo
        // es otro cliente, no otra versión de la misma web.
        content: isStudio
          ? structuredClone(DEFAULT_CONTENT)
          : structuredClone(content),
      },
    );
    switchProject(id);
    if (!isStudio) track("version_created");
  }, [switchProject, content]);

  /** El "Guardar otra versión" del cliente y el "Duplicar" del estudio son lo
      mismo por dentro: una copia de lo que hay en pantalla, con su nombre. */
  const duplicateProject = useCallback(() => {
    const current = listProjects().find((p) => p.id === projectId);
    const name = isStudio
      ? `${current?.name ?? "Proyecto"} (copia)`
      : freeName("Versión", 2); // la primera web no lleva número: "Mi web"
    const id = createProject(name, { config: raw, content });
    switchProject(id);
    if (!isStudio) track("version_saved");
  }, [projectId, raw, content, switchProject]);

  // Renombrar solo toca localStorage; el bump fuerza el re-render para que el
  // menú muestre el nombre nuevo.
  const renameCurrent = useCallback(
    (name) => {
      renameProject(projectId, name);
      bumpRegistry();
    },
    [projectId],
  );

  const deleteCurrent = useCallback(() => {
    const rest = listProjects().filter((p) => p.id !== projectId);
    if (!rest.length) return;
    deleteProject(projectId);
    switchProject(rest[0].id);
  }, [projectId, switchProject]);

  /**
   * Señala en el lienzo qué parte del sitio toca el control que se está mirando.
   *
   * Con retardo al encender: barrer el puntero por la lista de controles
   * encendería y apagaría el foco decenas de veces. Apagar es inmediato, para
   * que salir del panel no deje el resaltado colgando.
   *
   * Iluminar NUNCA desplaza el lienzo. Ir hasta allí es `revealInPreview`,
   * que solo se dispara con un clic deliberado.
   */
  const focusTimer = useRef(null);
  const revealLock = useRef(0);

  const focusInPreview = useCallback((affects) => {
    // Un "Ver" reciente manda: al pulsarlo, el puntero acaba encima de otros
    // controles mientras el panel se recoloca, y esos hover robaban o apagaban
    // el resaltado que el usuario acababa de pedir a propósito.
    if (Date.now() < revealLock.current) return;
    clearTimeout(focusTimer.current);
    if (!affects) {
      frameRef.current?.focus(null);
      return;
    }
    focusTimer.current = setTimeout(
      () => frameRef.current?.focus(affects),
      140,
    );
  }, []);

  const revealInPreview = useCallback((affects) => {
    clearTimeout(focusTimer.current);
    // Cubre la duración del desplazamiento suave.
    revealLock.current = Date.now() + 900;
    frameRef.current?.focus({ ...affects, scrollTo: Date.now() });
  }, []);

  /* ---- exportación ---- */

  const flash = (key) => {
    setCopied(key);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(null), 1600);
  };

  // El enlace lleva diseño + contenido (textos, secciones, imágenes por URL).
  // Las imágenes subidas se quedan fuera: un data URI no cabe en una URL.
  const previewLink = useMemo(
    () =>
      `${window.location.origin}/preview.html#${encoded}~${encodeContent(content)}`,
    [encoded, content],
  );

  // Para ti: abre el preview de ese diseño en modo estudio, con el botón de
  // "Descargar proyecto (.zip)". Lleva config + contenido (imágenes subidas no).
  const editLink = useMemo(
    () =>
      `${window.location.origin}/preview.html${STUDIO_QUERY}#${encoded}~${encodeContent(content)}`,
    [encoded, content],
  );

  const copyLink = async () => {
    await navigator.clipboard.writeText(previewLink);
    flash("link");
  };

  /**
   * Arrastre de la hoja.
   *
   * El desplazamiento se escribe DIRECTAMENTE sobre el nodo mientras dura el
   * gesto. Si pasara por estado de React, cada píxel del dedo provocaría un
   * render del panel entero y en un teléfono se vería a tirones. Al soltar,
   * React recupera el mando: se decide a qué altura encaja y el estado vuelve
   * a ser la única verdad.
   */
  const arrastrarHoja = (e) => {
    const hojaEl = hojaRef.current;
    if (!hojaEl || e.pointerType === "mouse") return; // en escritorio no hay hoja
    const y0 = e.clientY;
    arrastradoRef.current = false;
    const alto = hojaEl.getBoundingClientRect().height;
    const posicion = () => new DOMMatrixReadOnly(getComputedStyle(hojaEl).transform).m42;

    // Se agarra desde donde está AHORA, aunque siga moviéndose: leer la
    // posición en pantalla antes de cortar la transición evita el salto a su
    // reposo. Al cortarla, el valor calculado pasa a ser ese reposo.
    const actual = posicion();
    hojaEl.style.transition = "none";
    hojaEl.style.removeProperty("--hoja-arrastre");
    const reposo = posicion();
    // Y se queda ahí, sin esperar al primer movimiento del dedo.
    hojaEl.style.setProperty("--hoja-arrastre", `${actual - reposo}px`);
    // Los dos reposos: abierta (0) y asomada (44dvh, lo que baja en "peek").
    const asomada = hoja === "full" ? window.innerHeight * 0.44 : reposo;

    // Pasado un borde, la hoja sigue al dedo cada vez menos (como en iOS): se
    // nota que no hay más recorrido sin que se quede clavada.
    const goma = (exceso) => (exceso * alto * 0.55) / (alto + 0.55 * Math.abs(exceso));
    const acotar = (y) => (y < 0 ? -goma(-y) : y > asomada ? asomada + goma(y - asomada) : y);

    let y = actual;
    let movido = false;
    // Las últimas posiciones, para saber a qué velocidad iba el dedo al soltar.
    const huella = [{ y: e.clientY, t: e.timeStamp }];

    const mover = (ev) => {
      if (Math.abs(ev.clientY - y0) > 8) movido = true;
      y = acotar(actual + ev.clientY - y0);
      hojaEl.style.setProperty("--hoja-arrastre", `${y - reposo}px`);
      huella.push({ y: ev.clientY, t: ev.timeStamp });
      while (huella.length > 2 && ev.timeStamp - huella[0].t > 100) huella.shift();
    };

    const terminar = (ev, cancelado) => {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", cancelar);
      if (movido) {
        arrastradoRef.current = true;
        // Si el navegador no manda ese "click", que no se coma el siguiente toque.
        setTimeout(() => (arrastradoRef.current = false), 400);
      }

      // Velocidad al soltar (px/s) y dónde acabaría la hoja por inercia, con la
      // misma proyección que usa iOS: se decide por el gesto, no solo por la
      // distancia, así que un deslizamiento rápido y corto basta.
      const a = huella[0];
      const b = ev ? { y: ev.clientY, t: ev.timeStamp } : huella.at(-1);
      const v = b.t > a.t ? ((b.y - a.y) / (b.t - a.t)) * 1000 : 0;
      const d = 0.998;
      const proyectada = y + ((v / 1000) * d) / (1 - d);
      const destino = cancelado ? reposo : Math.abs(proyectada) < Math.abs(proyectada - asomada) ? 0 : asomada;

      // Cuanto más rápido iba el dedo, antes llega: la animación continúa el
      // gesto en vez de frenarlo. Después vuelve la transición del CSS.
      const ms = Math.round(Math.min(380, Math.max(220, 380 - Math.abs(v) * 0.08)));
      hojaEl.style.transition = `transform ${ms}ms cubic-bezier(0.32, 0.72, 0, 1)`;
      hojaEl.addEventListener("transitionend", () => (hojaEl.style.transition = ""), { once: true });
      hojaEl.style.removeProperty("--hoja-arrastre");
      if (!cancelado) setHoja(destino === 0 ? "full" : "peek");
    };
    const soltar = (ev) => terminar(ev, false);
    // El sistema puede interrumpir el gesto (una llamada, el gesto de volver):
    // la hoja vuelve a su sitio en vez de quedarse a medias.
    const cancelar = (ev) => terminar(ev, true);

    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar, { once: true });
    window.addEventListener("pointercancel", cancelar, { once: true });
  };

  // Un arrastre termina con un "click" en el propio tirador en algunos
  // navegadores; sin esto, la hoja se abriría y volvería a cerrarse sola.
  const alternarHoja = () => {
    if (arrastradoRef.current) {
      arrastradoRef.current = false;
      return;
    }
    setHoja((v) => (v === "full" ? "peek" : "full"));
  };

  /**
   * Al tocar algo que cambia el diseño, la hoja se aparta para que el cambio
   * se vea. Va en un solo sitio y no en los quince manejadores que ya existen:
   * cualquier control nuevo queda cubierto sin acordarse de esto.
   */
  const apartarHoja = (e) => {
    if (hoja !== "full") return;
    if (e.target.closest(".preset, .chip, .surprise, .opt, .sec__toggle")) {
      setHoja("peek");
    }
  };

  // Solo estudio. El código del export (JSZip incluido) se carga bajo demanda.
  const downloadZip = async () => {
    setZipping(true);
    try {
      const [{ buildProjectFiles }, { downloadProjectZip }] = await Promise.all(
        [import("../export/scaffold"), import("../export/zip")],
      );
      const { files, projectName } = buildProjectFiles(config, content);
      await downloadProjectZip(files, projectName);
    } finally {
      setZipping(false);
    }
  };

  return (
    <div className="shell" data-hoja={hoja}>
      <aside className="shell__panel" ref={hojaRef} onClickCapture={apartarHoja}>
        {/* Tirador de la hoja. Solo existe en móvil (el CSS lo esconde en
            escritorio), y es un botón de verdad: se puede arrastrar, pero
            también pulsar con el teclado o con un lector de pantalla. */}
        <button
          type="button"
          className="hoja__tirador"
          onPointerDown={arrastrarHoja}
          onClick={alternarHoja}
          aria-expanded={hoja === "full"}
        >
          <span className="hoja__asa" aria-hidden="true" />
          <span className="hoja__texto">
            {hoja === "full" ? "Ver mi web" : "Ajustar el diseño"}
          </span>
        </button>

        <div className="shell__brand">
          <div className="shell__brand-row">
            <HomeLink className="shell__home" size={28} />
            {/* {showPicker ? ( */}
            <ProjectMenu
              projectId={projectId}
              studio={isStudio}
              capped={atVersionCap}
              onSwitch={switchProject}
              onNew={newProject}
              onDuplicate={duplicateProject}
              onRename={renameCurrent}
              onDelete={deleteCurrent}
            />
          </div>
          {/* ) : (
            <span className="shell__logo">Maketa</span>
          )} */}
          <div className="shell__tabs">
            <button
              type="button"
              className={mode === "design" ? "is-active" : ""}
              onClick={() => setMode("design")}
            >
              Diseño
            </button>
            <button
              type="button"
              className={mode === "content" ? "is-active" : ""}
              onClick={() => setMode("content")}
            >
              Contenido
            </button>
          </div>
          <div className="shell__links">
            <button
              type="button"
              className="design shell__help"
              onClick={openTour}
            >
              ¿Cómo funciona?
            </button>
          </div>
          {atVersionCap && (
            <p className="shell__cap">
              Tres versiones es el máximo. Borra una para poder guardar otra.
            </p>
          )}
        </div>

        {saveFailed && (
          <div className="shell__warn" role="status">
            <span>
              No se ha podido guardar en este navegador: se ha quedado sin
              espacio. Copia el enlace para no perder este diseño.
            </span>
            <button type="button" onClick={copyLink}>
              {copied === "link" ? "Enlace copiado" : "Copiar enlace"}
            </button>
          </div>
        )}

        <ErrorBoundary
          fallback={(retry) => (
            <div className="panel-error">
              <p>Este panel ha fallado.</p>
              <button type="button" onClick={retry}>
                Reintentar
              </button>
            </div>
          )}
        >
          {mode === "design" ? (
            <Sidebar
              config={config}
              step={designStep}
              onStep={setDesignStep}
              onContact={openContact}
              onSet={set}
              onApplyPreset={applyPreset}
              onApplyType={applyType}
              onBrandColor={setBrandColor}
              onToggleMode={toggleMode}
              onSurprise={surprise}
              onFocus={focusInPreview}
              onReveal={revealInPreview}
              onSwitchAesthetic={switchAesthetic}
              onToggleSection={toggleSection}
              onMoveSection={moveSection}
            />
          ) : (
            <ContentForm
              config={config}
              content={content}
              onChange={setContent}
              onReset={() => setContent(DEFAULT_CONTENT)}
            />
          )}
        </ErrorBoundary>

        <footer className="shell__legal">
          <a href="/aviso-legal.html" target="_blank" rel="noopener noreferrer">
            Aviso legal
          </a>
          <a href="/privacidad.html" target="_blank" rel="noopener noreferrer">
            Privacidad
          </a>
          <a href="/cookies.html" target="_blank" rel="noopener noreferrer">
            Cookies
          </a>
        </footer>

        {QUE_ES && (
          <div
            className="shell__about"
            dangerouslySetInnerHTML={{ __html: QUE_ES }}
          />
        )}
      </aside>

      <main className="shell__stage-wrap">
        <div className="shell__bar">
          <HomeLink className="shell__home shell__home--bar" size={30} />
          <div className="shell__devices">
            <button
              className={device === "desktop" ? "is-active" : ""}
              onClick={() => setDevice("desktop")}
              type="button"
            >
              Escritorio
            </button>
            <button
              className={device === "mobile" ? "is-active" : ""}
              onClick={() => setDevice("mobile")}
              type="button"
            >
              Móvil
            </button>
          </div>

          {isStudio && violations.length > 0 && (
            <p
              className="shell__violations"
              title={violations.map((v) => v.reason).join("\n")}
            >
              {violations.length} ajuste{violations.length > 1 ? "s" : ""}{" "}
              automático
              {violations.length > 1 ? "s" : ""}
            </p>
          )}

          <div className="shell__actions">
            <button
              type="button"
              onClick={undo}
              disabled={!canUndo}
              className="shell__undo"
              title="Deshacer (⌘Z)"
            >
              <Icon set="tabler" name="undo" size={15} />
              Deshacer
            </button>
            {canRedo && (
              <button
                type="button"
                onClick={redo}
                className="shell__redo"
                aria-label="Rehacer"
                title="Rehacer (⇧⌘Z)"
              >
                <Icon set="tabler" name="redo" size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setRaw(DEFAULT_CONFIG)}
              className="shell__reset"
              title="Vuelve al diseño por defecto (se puede deshacer)"
            >
              <Icon set="tabler" name="refresh" size={15} />
              Reiniciar
            </button>
            <button onClick={copyLink} type="button" className="shell__ghost">
              {copied === "link" ? "Copiado" : "Copiar enlace"}
            </button>
            {isStudio && (
              <button
                onClick={downloadZip}
                type="button"
                className="shell__ghost shell__dl"
                disabled={zipping}
              >
                {zipping ? "Empaquetando…" : "Descargar .zip"}
              </button>
            )}
            <button
              onClick={openContact}
              type="button"
              className={`shell__cta${aurora ? " is-aurora" : ""}`}
            >
              Quiero esta web <svg className="shell__arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </button>
          </div>
        </div>

        <div className="shell__stage-row">
          <PreviewFrame
            ref={frameRef}
            config={config}
            content={content}
            device={device}
          />
        </div>
      </main>

      <ContactModal
        open={showContact}
        onClose={() => setShowContact(false)}
        content={content}
        previewLink={previewLink}
        editLink={editLink}
        versionName={projects.length > 1 ? active?.name : null}
      />

      <Tour
        steps={TOUR_STEPS}
        open={showTour}
        onClose={closeTour}
        onReveal={revealInPreview}
        panel={designStep}
        onPanel={setDesignStep}
        tab={mode}
        onTab={setMode}
        askSector={content?.brand?.name === DEFAULT_CONTENT.brand.name}
        onSector={(id) => {
          const preset = getPreset(id);
          if (preset) applyPreset(preset);
        }}
      />
    </div>
  );
}
