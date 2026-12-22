/**
 * Motor de completitud del FUF (DS 44/2024).
 *
 * ESPEJO de Frontend/src/utils/completitud.ts — mantener sincronizados.
 *
 * Es el ÚNICO lugar donde se decide si un requisito está cumplido. Antes de esto
 * el cálculo vivía inline en ObraDetalle.tsx como booleanos y porcentajes por
 * fase, sin estados normalizados y sin forma de excluir del denominador lo que no
 * aplica: una obra de 8 personas aparecía incumpliendo el comité paritario que no
 * le corresponde.
 *
 * SEIS ESTADOS, y dos de ellos no penalizan:
 *
 *   Cumplido       la evidencia existe y está completa (firmada si se exige).
 *   Parcial        la evidencia existe pero le falta algo (típicamente la firma).
 *   Pendiente      no hay evidencia y todavía hay plazo.
 *   Vencido        no hay evidencia y el plazo ya pasó.
 *   NoAplica       el requisito no es exigible a este ámbito. DERIVADO, nunca a mano.
 *   FueraDeAlcance el sistema no lo cubre por decisión de producto.
 *
 * `NoAplica` y `FueraDeAlcance` SALEN DEL DENOMINADOR. Un porcentaje que castiga
 * por no tener lo que no corresponde miente, y el usuario deja de creerle.
 *
 * `NoAplica` se DERIVA siempre del servicio de cálculo (dotación y ámbito). Si se
 * pudiera marcar a mano, el sistema estaría certificando una exención que nadie
 * comprobó.
 */

const ESTADO_REQUISITO = {
    CUMPLIDO: 'Cumplido',
    PARCIAL: 'Parcial',
    PENDIENTE: 'Pendiente',
    VENCIDO: 'Vencido',
    NO_APLICA: 'NoAplica',
    FUERA_DE_ALCANCE: 'FueraDeAlcance',
};

/**
 * Qué documento subir para que un requisito avance, o null si subir un archivo
 * no lo resuelve.
 *
 * Antes la interfaz subía siempre el PRIMER tipo del requisito, y en varios eso
 * es lo que ya está: en el mapa de riesgos (ítem 53) falta la evidencia de que
 * está publicado y se volvía a subir el mapa; en el Reglamento (49), el
 * comprobante de la DT y se subía otro reglamento. El estado no cambiaba nunca.
 * Solo quien evalúa sabe qué falta, así que la respuesta sale de acá.
 *
 * Una definición la da explícita en su resultado (`cargar`). Si no, se deduce:
 * solo cuando no hay nada cargado (Pendiente o Vencido) y el requisito se
 * acredita subiendo un archivo de su tipo. Un Parcial casi nunca se resuelve
 * subiendo otro archivo —falta una firma, una fecha, un envío—, y los que viven
 * en otro módulo o se informan a destinatarios se resuelven allá.
 */
function cargaPara(def, resultado) {
    if (resultado && resultado.cargar !== undefined) return resultado.cargar;
    const estado = resultado?.estado;
    const tipos = def.tipos || [];
    if (tipos.length === 0 || def.modulo || def.agregado || resultado?.distribucion) return null;
    // Las capacitaciones admiten el certificado de una dictada fuera aunque la
    // actividad agendada esté a medias.
    if (resultado?.acreditacion) return estado === ESTADO_REQUISITO.CUMPLIDO ? null : { tipo: tipos[0], que: null };
    if (estado === ESTADO_REQUISITO.PENDIENTE || estado === ESTADO_REQUISITO.VENCIDO) return { tipo: tipos[0], que: null };
    return null;
}

/** Estados que no entran al denominador del porcentaje. */
const ESTADOS_NO_PENALIZAN = new Set([ESTADO_REQUISITO.NO_APLICA, ESTADO_REQUISITO.FUERA_DE_ALCANCE]);

/**
 * Los bloques ya no se definen acá: son las QUINCE SECCIONES del formulario, y
 * viven en lib/fuf.js. Antes esto agrupaba por tema en diez bloques inventados,
 * de modo que el panel y el formulario no hablaban el mismo idioma.
 *
 * Se conserva el nombre `BLOQUE_FUF` para no romper a quien lo importe, pero su
 * contenido se deriva del catálogo: si alguien agrega una sección allá, aparece
 * acá sola.
 */
const { plural } = require('./utils/plural');
const { SECCIONES_FUF, seccionDeItem } = require('./fuf');
const A = require('./aplicabilidad');

const BLOQUE_FUF = Object.fromEntries(
    SECCIONES_FUF.map((s) => [`S${s.numero}`, s.nombre])
);

/** Nombre de la sección del formulario a la que pertenece un ítem. */
const bloqueDeItem = (numero) => seccionDeItem(numero)?.nombre || 'Sin sección';

// ─── Evidencia documental ────────────────────────────────────────────────────

/** ¿El documento existe y tiene archivo? Sin archivo no hay documento. */
const tieneArchivo = (doc) => Boolean(doc && (doc.s3Key || doc.archivoUrl));

/**
 * ¿Le faltan firmas al documento?
 *
 * Regla del encargo (§6): un requisito NO está `Cumplido` si su documento tiene
 * firma pendiente. El estado se DERIVA del módulo de firmas (las asignaciones del
 * propio documento), no de un campo duplicado que se desincroniza.
 *
 * Un documento sin firmantes asignados no está "pendiente de firma": está sin
 * difundir, que es otra cosa y la decide cada requisito.
 */
function firmasPendientes(doc) {
    const asignaciones = Array.isArray(doc?.asignaciones) ? doc.asignaciones : [];
    if (asignaciones.length === 0) return 0;
    return asignaciones.filter((a) => a?.estado !== 'firmado' && !a?.fechaFirma).length;
}

const firmoAsignacion = (a) => a?.estado === 'firmado' || Boolean(a?.fechaFirma);

/** "Ana Rojas", "Ana Rojas y Juan Pérez", "Ana Rojas, Juan Pérez y 3 personas más". */
function listarNombres(nombres) {
    const n = nombres.map((x) => x || 'una persona sin nombre');
    if (n.length <= 1) return n[0] || '';
    if (n.length === 2) return `${n[0]} y ${n[1]}`;
    if (n.length === 3) return `${n[0]}, ${n[1]} y ${n[2]}`;
    return `${n[0]}, ${n[1]} y ${n.length - 2} personas más`;
}

/**
 * Firmas que faltan en la evidencia de un requisito, como acción.
 *
 * Los ítems 9 y 19 dicen por sí mismos qué firma falta. El resto de los
 * documentos con firmantes asignados quedaba con "Firmas pendientes" en el
 * repositorio y nada más: no decía de quién ni ofrecía cómo pedirlas. Esto lo
 * resuelve una vez para todos, mirando el documento vigente de cada tipo del
 * requisito. No cambia el estado: eso lo decide cada definición.
 *
 * No aplica a lo que se resuelve de otra forma: un envío (distribución) o un
 * agregado. Sí a los requisitos de un módulo: el registro de una capacitación
 * (ítem 19) vive en Actividades, pero quienes no firman se nombran igual.
 */
function accionFirmasPendientes(def, resultado, ctx) {
    const estado = resultado?.estado;
    if (estado !== ESTADO_REQUISITO.PARCIAL && estado !== ESTADO_REQUISITO.CUMPLIDO) return null;
    if (!def.tipos?.length || def.agregado || resultado?.distribucion) return null;
    const docs = (ctx.documentos || []).filter((d) => tieneArchivo(d) && d.estado !== 'archivado');
    for (const tipo of def.tipos) {
        const doc = docs.filter((d) => d.tipo === tipo).sort((a, b) => ((b.version || 0) - (a.version || 0))
            || String(b.fecha || b.updatedAt || b.createdAt || '').localeCompare(String(a.fecha || a.updatedAt || a.createdAt || '')))[0];
        if (!doc) continue;
        const asignaciones = Array.isArray(doc.asignaciones) ? doc.asignaciones : [];
        const pendientes = asignaciones.filter((a) => !firmoAsignacion(a));
        if (pendientes.length === 0) continue;
        return {
            tipo: 'recordar_firmas',
            documentId: doc.documentId,
            personaIds: pendientes.map((a) => a.personaId).filter(Boolean),
            pendientes: pendientes.length,
            total: asignaciones.length,
            falta: `la firma de ${listarNombres(pendientes.map((a) => a.nombre))}`,
        };
    }
    return null;
}

/**
 * Estado de un requisito que se acredita con UN documento.
 *
 * @param {object|null} doc
 * @param {object} [opciones]
 * @param {boolean} [opciones.exigeFirma]  Si la norma exige firma o difusión.
 * @param {string}  [opciones.fechaLimite] ISO. Si pasó y no hay documento, Vencido.
 * @param {Date}    [opciones.ahora]
 */
function estadoPorDocumento(doc, { exigeFirma = false, fechaLimite = null, ahora = new Date() } = {}) {
    if (!tieneArchivo(doc)) {
        const vencido = fechaLimite && new Date(fechaLimite).getTime() < ahora.getTime();
        return {
            estado: vencido ? ESTADO_REQUISITO.VENCIDO : ESTADO_REQUISITO.PENDIENTE,
            detalle: vencido ? 'El plazo venció sin documento cargado.' : 'Falta cargar el documento.',
        };
    }
    if (exigeFirma) {
        const destinatarios = (doc.asignaciones || []).length;
        // Cargado pero sin nadie a quien difundirlo: la norma exige el acuse, así
        // que tener el archivo no basta.
        if (destinatarios === 0) {
            return { estado: ESTADO_REQUISITO.PARCIAL, detalle: 'Documento cargado, sin destinatarios asignados.' };
        }
        const faltan = firmasPendientes(doc);
        if (faltan > 0) {
            return {
                estado: ESTADO_REQUISITO.PARCIAL,
                detalle: `Documento cargado, ${plural(faltan, 'firma pendiente', 'firmas pendientes')}.`,
            };
        }
    }
    return { estado: ESTADO_REQUISITO.CUMPLIDO, detalle: 'Documento cargado.' };
}

// ─── Evaluación ──────────────────────────────────────────────────────────────

/**
 * Documentos que acreditan requisitos DE ESTE ÁMBITO.
 *
 * Las definiciones buscan evidencia por TIPO, no por obra, así que sin acotar
 * antes cada ámbito se cumplía con papeles ajenos: la obra Norte daba por bueno
 * el Programa de Trabajo de la obra Sur, y la entidad empleadora daba por bueno
 * el de cualquiera de las dos.
 *
 * La regla es la misma en los dos sentidos: cada ámbito se acredita con lo suyo.
 *   - Obra: sus documentos MÁS los de la entidad, porque el Reglamento Interno se
 *     carga una vez y rige en todas las faenas.
 *   - Entidad empleadora: solo los suyos. Los de una obra tienen su propio panel
 *     y prestarlos acá deja en verde el lugar de trabajo de la casa matriz.
 */
function documentosDelAmbito(documentos, ambito, obraId = null) {
    const lista = documentos || [];
    return ambito === 'obra'
        ? lista.filter((d) => !d.obraId || d.obraId === obraId)
        : lista.filter((d) => !d.obraId);
}

/**
 * Evalúa una lista de definiciones de requisito contra un contexto.
 *
 * Una definición es `{ id, item, bloque, titulo, ambito, evaluar(ctx) }`, donde
 * `evaluar` devuelve `{ estado, detalle }`. Cada módulo aporta las suyas: el motor
 * no conoce el dominio de nadie, solo normaliza y agrega. Eso es lo que permite
 * que el panel y el export lean exactamente lo mismo.
 *
 * Una definición con `agregado: true` no tiene evidencia propia: se responde
 * mirando cómo quedó el resto del formulario (el ítem 60). Ésas corren en una
 * SEGUNDA pasada y reciben los requisitos ya resueltos como segundo argumento,
 * sin incluirse a sí mismas: un ítem que se mira al espejo se daría por cumplido
 * solo.
 */
function evaluarCompletitud(definiciones, ctx = {}) {
    const todas = definiciones || [];
    const directas = todas.filter((d) => !d.agregado);
    const agregadas = todas.filter((d) => d.agregado);

    const evaluar = (def, previos) => {
        let resultado;
        try {
            // La condición se resuelve ANTES de evaluar. Un requisito que no
            // corresponde a la obra no se pregunta: exigirle un procedimiento de
            // maquinaria a una obra sin maquinaria es un rojo que nadie puede
            // cerrar. Y si falta el dato para decidir, se evalúa igual y se avisa:
            // suponer que no aplica es como se pierde una obligación.
            const aplicabilidad = def.condicion
                ? A.evaluarAplicabilidad(def.condicion, ctx)
                : A.APLICABILIDAD.APLICA;

            if (aplicabilidad === A.APLICABILIDAD.NO_APLICA) {
                resultado = {
                    estado: ESTADO_REQUISITO.NO_APLICA,
                    detalle: A.RAZON_NO_APLICA[def.condicion] || 'No corresponde a esta obra.',
                };
            } else {
                resultado = def.evaluar ? def.evaluar(ctx, previos) : { estado: ESTADO_REQUISITO.PENDIENTE };
                if (aplicabilidad === A.APLICABILIDAD.VERIFICAR && resultado?.estado === ESTADO_REQUISITO.PENDIENTE) {
                    resultado = {
                        ...resultado,
                        detalle: `${A.RAZON_VERIFICAR[def.condicion]} ${resultado.detalle || ''}`.trim(),
                    };
                }
            }
        } catch (err) {
            // Un requisito que revienta no puede dar por cumplido el conjunto ni
            // tumbar el panel entero: se reporta como pendiente con el motivo.
            resultado = { estado: ESTADO_REQUISITO.PENDIENTE, detalle: `No evaluable: ${err.message}` };
        }

        // Firmas pendientes. Si alguien asignó firmantes al documento que acredita
        // el requisito, esas firmas SON la constancia (que se informó, que se
        // asistió): mientras falten, el documento no acredita lo que dice, aunque
        // la definición lo diera por cumplido con el archivo cargado. Pasa a
        // Parcial —medio punto, como cualquier incompleto— marcado como
        // `pendienteFirma`, y lo que resuelve es recoger las firmas, no cargar.
        // Un documento sin firmantes asignados no cambia, y tampoco un requisito que
        // acredita OTRA evidencia: una capacitación ejecutada en la plataforma con
        // sus asistentes firmados no depende de un certificado aparte sin firmar.
        const accion = resultado?.accion || accionFirmasPendientes(def, resultado, ctx);
        const acreditaElDocumento = resultado?.acreditacion?.via !== 'actividad';
        if (resultado?.estado === ESTADO_REQUISITO.CUMPLIDO && accion?.tipo === 'recordar_firmas' && acreditaElDocumento) {
            resultado = {
                ...resultado,
                estado: ESTADO_REQUISITO.PARCIAL,
                pendienteFirma: true,
                cargar: null,
                detalle: `${resultado.detalle ? `${resultado.detalle} ` : ''}Firmaron ${accion.total - accion.pendientes} de ${accion.total}.`,
            };
        }
        return {
            id: def.id,
            item: def.item ?? null,
            // La sección se DERIVA del número de ítem contra el catálogo del
            // formulario. Una definición puede forzarla, pero no debería: si
            // difiere del catálogo, el panel y el FUF dejan de coincidir.
            bloque: def.bloque || (def.item != null ? bloqueDeItem(def.item) : null),
            titulo: def.titulo || def.id,
            ambito: def.ambito || 'ambos',
            // Evidencia que sostiene el requisito, para que el repositorio la
            // muestre sin recalcular a qué ítem corresponde cada documento.
            tipos: def.tipos || [],
            modulo: def.modulo || null,
            // Desglose por destinatario, cuando el requisito se acredita
            // informando a alguien (Art. 57 inc. 2 y equivalentes). Lo calcula la
            // definición al evaluar; el motor solo lo deja pasar para que la
            // interfaz lo muestre sin volver a calcularlo. Duplicar esta regla en
            // el cliente es la forma segura de que panel y pantalla discrepen.
            distribucion: resultado?.distribucion || null,
            // Literales internos de un requisito que la norma enumera por letras
            // (el Art. 22 del ítem 1). Se calculan al evaluar y viajan para que el
            // repositorio muestre el desglose sin volver a resolverlo.
            subrequisitos: resultado?.subrequisitos || null,
            // Cómo se puede acreditar un requisito que admite dos vías: agendar la
            // actividad en la plataforma o cargar el certificado de una dictada
            // fuera. Viaja para que la pantalla ofrezca ambas sin deducir nada.
            acreditacion: resultado?.acreditacion || null,
            // Qué subir para avanzar (`{ tipo, que }`) o null. Ver `cargaPara`.
            cargar: cargaPara(def, resultado),
            // Cuando lo que resuelve el requisito no es un archivo (designar a
            // alguien, pedir una firma), la definición dice cuál acción es.
            accion,
            // El requisito solo espera firmas: la pantalla y el export lo llaman
            // "Pendiente de firma" en vez de "Incompleto". El estado sigue siendo
            // Parcial, así que pesa igual en el porcentaje.
            pendienteFirma: resultado?.estado === ESTADO_REQUISITO.PARCIAL && Boolean(resultado?.pendienteFirma),
            // Requisito que se activa con un hecho (prescripción, riesgo grave,
            // examen, desviación) y todavía no ocurre ninguno. Está fuera del
            // porcentaje como cualquier NoAplica, pero la pantalla y el export lo
            // llaman "Sin registros" y conservan la carga: no es una exención,
            // es que aún no hay nada que acreditar.
            sinRegistros: resultado?.estado === ESTADO_REQUISITO.NO_APLICA && Boolean(resultado?.sinRegistros),
            // Qué declaración de la obra decide si este requisito corresponde, y
            // cómo quedó esa decisión. Viaja para que la pantalla pueda PEDIR el
            // dato cuando falta: sin esto, un requisito en `verificar` se quedaría
            // ahí para siempre porque nadie sabría qué preguntar.
            condicion: def.condicion || null,
            aplicabilidad: def.condicion ? A.evaluarAplicabilidad(def.condicion, ctx) : null,
            estado: resultado?.estado || ESTADO_REQUISITO.PENDIENTE,
            detalle: resultado?.detalle || null,
            // Justificación normativa del NoAplica: el indice del expediente la
            // exige, porque ocultar lo faltante es peor que declararlo.
            justificacion: resultado?.estado === ESTADO_REQUISITO.NO_APLICA
                ? (resultado?.detalle || 'No exigible a este ámbito.')
                : null,
        };
    };

    const directos = directas.map((def) => evaluar(def, null));
    // Los agregados leen el resultado de los demás, ya limpio de lo que no se
    // emite: preguntar por lo que la plataforma no cubre los dejaría en rojo por
    // algo que no se puede resolver desde acá.
    const visiblesDirectos = directos.filter((r) => r.estado !== ESTADO_REQUISITO.FUERA_DE_ALCANCE);
    const evaluados = [...directos, ...agregadas.map((def) => evaluar(def, visiblesDirectos))];

    // Lo que la plataforma NO cubre no se devuelve.
    //
    // Decirle al usuario "fuera de alcance del sistema" DENTRO del sistema no le
    // resuelve nada: no puede actuar sobre eso desde acá. Esos requisitos se
    // acreditan fuera de la plataforma y su cumplimiento lo documenta quien lleva
    // la prevención. Las definiciones se conservan porque dejan escrito CUÁLES son
    // y por qué, pero no llegan ni al panel ni al repositorio ni al export.
    //
    // `itemsNoCubiertos` viaja para que la vista tampoco pinte la fila del ítem:
    // sin eso caería en el "Sin cubrir" de los ítems aún no implementados, que es
    // otra cosa distinta.
    const requisitos = evaluados.filter((r) => r.estado !== ESTADO_REQUISITO.FUERA_DE_ALCANCE);
    const itemsNoCubiertos = [...new Set(
        evaluados
            .filter((r) => r.estado === ESTADO_REQUISITO.FUERA_DE_ALCANCE && r.item != null)
            .map((r) => r.item)
    )];

    return { requisitos, itemsNoCubiertos, resumen: resumirCompletitud(requisitos) };
}

/**
 * Resumen agregado. El denominador excluye lo que no penaliza, y `Parcial` cuenta
 * como medio: un documento cargado sin firmar no es lo mismo que no tenerlo, pero
 * tampoco es cumplimiento.
 */
function resumirCompletitud(requisitos) {
    const lista = Array.isArray(requisitos) ? requisitos : [];
    const porEstado = {};
    for (const e of Object.values(ESTADO_REQUISITO)) porEstado[e] = 0;
    for (const r of lista) porEstado[r.estado] = (porEstado[r.estado] || 0) + 1;

    const exigibles = lista.filter((r) => !ESTADOS_NO_PENALIZAN.has(r.estado));
    const denominador = exigibles.length;
    const puntaje = exigibles.reduce((n, r) => {
        if (r.estado === ESTADO_REQUISITO.CUMPLIDO) return n + 1;
        if (r.estado === ESTADO_REQUISITO.PARCIAL) return n + 0.5;
        return n;
    }, 0);

    return {
        total: lista.length,
        exigibles: denominador,
        excluidos: lista.length - denominador,
        cumplidos: porEstado[ESTADO_REQUISITO.CUMPLIDO],
        porEstado,
        progreso: denominador > 0 ? Math.round((puntaje / denominador) * 100) : 0,
    };
}

/** Agrupa los requisitos por bloque del FUF, conservando el resumen de cada uno. */
function agruparPorBloque(requisitos) {
    const mapa = new Map();
    for (const r of requisitos || []) {
        const clave = r.bloque || 'Sin bloque';
        if (!mapa.has(clave)) mapa.set(clave, []);
        mapa.get(clave).push(r);
    }
    return [...mapa.entries()].map(([bloque, items]) => ({
        bloque, requisitos: items, resumen: resumirCompletitud(items),
    }));
}

module.exports = {
    ESTADO_REQUISITO, ESTADOS_NO_PENALIZAN, BLOQUE_FUF, bloqueDeItem,
    tieneArchivo, firmasPendientes, accionFirmasPendientes, estadoPorDocumento, documentosDelAmbito,
    evaluarCompletitud, resumirCompletitud, agruparPorBloque,
};
