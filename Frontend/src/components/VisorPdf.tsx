import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import { FiMinus, FiPlus } from 'react-icons/fi';
import PreviewStatus from './PreviewStatus';

type PdfJs = typeof import('pdfjs-dist');
interface Medida { ancho: number; alto: number }

/** 1 es la hoja a lo ancho del visor. */
const ACERCAMIENTOS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** Más ancha que esto (unos 890 px en una carta), la hoja obliga a leer moviendo la cabeza. */
const ESCALA_MAXIMA = 1.5;
/** Safari en iOS no dibuja lienzos de más de 16,7 millones de píxeles. */
const PIXELES_MAXIMOS = 16_000_000;

/**
 * Visor de PDF dibujado con PDF.js, una hoja bajo otra.
 *
 * El del navegador no sirve en los teléfonos (Chrome en Android no muestra PDFs
 * dentro de un <iframe> y Safari en iOS muestra solo la primera página) y en
 * escritorio trae su propia barra oscura, que competía con el documento.
 *
 * Solo se dibujan las hojas cercanas a lo que se está viendo: un reglamento
 * puede tener cientos. PDF.js se carga recién al abrir un PDF.
 *
 * Se monta con `key={url}`: su estado es de un solo archivo.
 */
export default function VisorPdf({ url, nombre, onError }: { url: string; nombre?: string; onError?: () => void }) {
    const mesa = useRef<HTMLDivElement>(null);
    const [doc, setDoc] = useState<{ pdfjs: PdfJs; pdf: PDFDocumentProxy; primera: Medida } | null>(null);
    const [fallo, setFallo] = useState(false);
    const [ancho, setAncho] = useState(0);
    const [zoom, setZoom] = useState(1);
    const [actual, setActual] = useState(1);
    const alFallar = useRef(onError);
    useEffect(() => { alFallar.current = onError; }, [onError]);

    useEffect(() => {
        let cancelado = false;
        let destruir: (() => void) | null = null;
        (async () => {
            try {
                const [pdfjs, { default: workerUrl }] = await Promise.all([
                    import('pdfjs-dist'),
                    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
                ]);
                if (cancelado) return;
                pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
                // Los publica vite-pdfjs.ts.
                const recursos = new URL(`${import.meta.env.BASE_URL}pdfjs-${pdfjs.version}/`, document.baseURI).href;
                const tarea = pdfjs.getDocument({
                    url, wasmUrl: `${recursos}wasm/`, standardFontDataUrl: `${recursos}standard_fonts/`, cMapUrl: `${recursos}cmaps/`,
                });
                destruir = () => { tarea.destroy(); };
                const pdf = await tarea.promise;
                const vista = (await pdf.getPage(1)).getViewport({ scale: 1 });
                if (!cancelado) setDoc({ pdfjs, pdf, primera: { ancho: vista.width, alto: vista.height } });
            } catch (err) {
                if (cancelado) return;
                console.error('No se pudo dibujar el PDF:', err);
                setFallo(true);
                alFallar.current?.();
            }
        })();
        return () => { cancelado = true; destruir?.(); };
    }, [url]);

    // El ancho libre de la mesa, sin sus márgenes ni la barra de desplazamiento.
    useLayoutEffect(() => {
        const caja = mesa.current;
        if (!caja) return;
        const medir = () => {
            const { paddingLeft, paddingRight } = getComputedStyle(caja);
            setAncho(caja.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
        };
        medir();
        const observador = new ResizeObserver(medir);
        observador.observe(caja);
        return () => observador.disconnect();
    }, [doc]);

    // Al acercar o alejar se conserva lo que se estaba leyendo.
    const lugar = useRef<number | null>(null);
    useLayoutEffect(() => {
        const caja = mesa.current;
        if (!caja || lugar.current === null) return;
        caja.scrollTop = lugar.current * caja.scrollHeight - caja.clientHeight / 2;
        caja.scrollLeft = (caja.scrollWidth - caja.clientWidth) / 2;
        lugar.current = null;
    }, [zoom]);

    const acercar = (nuevo: number) => {
        const caja = mesa.current;
        if (caja) lugar.current = (caja.scrollTop + caja.clientHeight / 2) / caja.scrollHeight;
        setZoom(nuevo);
    };

    const alDesplazar = () => {
        const caja = mesa.current;
        if (!caja) return;
        const mitad = caja.scrollTop + caja.clientHeight / 2;
        const hojas = Array.from(caja.querySelectorAll<HTMLElement>('.pdf-hoja'));
        setActual(Math.max(1, hojas.filter((hoja) => hoja.offsetTop <= mitad).length));
    };

    if (fallo) return <PreviewStatus status="error" errorText="No se pudo mostrar el documento. Puedes descargarlo." />;
    if (!doc) return <PreviewStatus status="loading" errorText="" />;

    const paso = ACERCAMIENTOS.indexOf(zoom);
    const total = doc.pdf.numPages;
    return (
        <div className="pdf-visor">
            <div ref={mesa} className="pdf-mesa" tabIndex={0} role="region" aria-label="Contenido del documento" onScroll={alDesplazar}>
                {ancho > 0 && Array.from({ length: total }, (_, i) => (
                    <Hoja key={i} pdfjs={doc.pdfjs} pdf={doc.pdf} numero={i + 1} estimada={doc.primera} ancho={ancho} zoom={zoom} mesa={mesa}
                        etiqueta={`${nombre || 'Documento'}, página ${i + 1} de ${total}`} />
                ))}
            </div>
            <div className="pdf-control" role="group" aria-label="Página y tamaño">
                {total > 1 && <span className="pdf-control-pagina"><span className="fm-sr">Página </span>{actual} <span>de {total}</span></span>}
                <button type="button" onClick={() => acercar(ACERCAMIENTOS[paso - 1])} disabled={paso === 0} aria-label="Alejar" title="Alejar"><FiMinus size={16} /></button>
                <button type="button" className="pdf-control-zoom" onClick={() => acercar(1)} aria-label={`Tamaño ${zoom * 100}%. Volver a 100%`} title="Volver a 100%">{zoom * 100}%</button>
                <button type="button" onClick={() => acercar(ACERCAMIENTOS[paso + 1])} disabled={paso === ACERCAMIENTOS.length - 1} aria-label="Acercar" title="Acercar"><FiPlus size={16} /></button>
            </div>
        </div>
    );
}

/** Una hoja: reserva su lugar desde el principio y se dibuja al acercarse a ella. */
function Hoja({ pdfjs, pdf, numero, estimada, ancho, zoom, mesa, etiqueta }: {
    pdfjs: PdfJs;
    pdf: PDFDocumentProxy;
    numero: number;
    /** La medida de la primera: casi siempre es la misma, y evita pedir todas al abrir. */
    estimada: Medida;
    ancho: number;
    zoom: number;
    mesa: React.RefObject<HTMLDivElement | null>;
    etiqueta: string;
}) {
    const hoja = useRef<HTMLDivElement>(null);
    const papel = useRef<HTMLDivElement>(null);
    const texto = useRef<HTMLDivElement>(null);
    const [cerca, setCerca] = useState(false);
    const [medida, setMedida] = useState(estimada);
    const escala = Math.min(ancho / medida.ancho, ESCALA_MAXIMA) * zoom;

    useEffect(() => {
        if (!hoja.current) return;
        const observador = new IntersectionObserver(([entrada]) => setCerca(entrada.isIntersecting), { root: mesa.current, rootMargin: '100% 0px' });
        observador.observe(hoja.current);
        return () => observador.disconnect();
    }, [mesa]);

    const limpiar = useCallback(() => {
        papel.current?.replaceChildren();
        texto.current?.replaceChildren();
    }, []);

    useEffect(() => {
        // Lejos, el lienzo se suelta: cientos de hojas dibujadas agotan la memoria de un teléfono.
        if (!cerca) { limpiar(); return; }
        let cancelado = false;
        let dibujo: RenderTask | null = null;
        let capa: TextLayer | null = null;
        (async () => {
            try {
                const pagina = await pdf.getPage(numero);
                if (cancelado) return;
                const real = pagina.getViewport({ scale: 1 });
                if (Math.abs(real.width - medida.ancho) > 0.5 || Math.abs(real.height - medida.alto) > 0.5) {
                    // Con la medida real cambia la escala, y este efecto vuelve a correr.
                    setMedida({ ancho: real.width, alto: real.height });
                    return;
                }
                const nitidez = Math.min(Math.min(window.devicePixelRatio || 1, 2) * escala, Math.sqrt(PIXELES_MAXIMOS / (real.width * real.height)));
                const vista = pagina.getViewport({ scale: nitidez });
                const lienzo = document.createElement('canvas');
                lienzo.width = Math.floor(vista.width);
                lienzo.height = Math.floor(vista.height);
                lienzo.setAttribute('role', 'img');
                lienzo.setAttribute('aria-label', etiqueta);
                dibujo = pagina.render({ canvas: lienzo, viewport: vista });
                await dibujo.promise;
                if (cancelado) return;
                // Recién ahora reemplaza al anterior: al acercar, la hoja no parpadea en blanco.
                papel.current?.replaceChildren(lienzo);

                // El texto, transparente sobre la imagen: se selecciona, se copia y lo lee un lector de pantalla.
                if (!texto.current) return;
                texto.current.replaceChildren();
                capa = new pdfjs.TextLayer({ textContentSource: pagina.streamTextContent(), container: texto.current, viewport: pagina.getViewport({ scale: escala }) });
                await capa.render();
            } catch (err) {
                if (!cancelado) console.error(`No se pudo dibujar la página ${numero}:`, err);
            }
        })();
        return () => { cancelado = true; dibujo?.cancel(); capa?.cancel(); };
    }, [cerca, escala, medida, pdf, pdfjs, numero, etiqueta, limpiar]);

    return (
        <div ref={hoja} className="pdf-hoja" style={{ width: medida.ancho * escala, height: medida.alto * escala, ['--total-scale-factor' as string]: escala }}>
            <div ref={papel} />
            <div ref={texto} className="textLayer" />
        </div>
    );
}
