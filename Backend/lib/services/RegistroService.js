/**
 * RegistroService
 *
 * Servicio de consolidacion (read-model) para los registros normativos del
 * DS44 que se generan bajo demanda a partir de datos ya firmados:
 *   - Registro AT/EP e Incidentes Peligrosos (Arts. 71-72).
 *
 * Principio de diseño (ver Plan DS44 Fase C1): el registro NO es un documento
 * suelto con firma decorativa. Es un snapshot inmutable consolidado desde
 * incidentes + actividades firmadas + indicadores de siniestralidad, firmado
 * via FirmaService (firma real, verificable) y con hash reproducible.
 *
 * Consistencia > disponibilidad: la firma se persiste en SignaturesTable
 * (registro inmutable) y el documento referencia el mismo token + hash.
 */

const { v4: uuidv4 } = require('uuid');
const { calcularHuella, verificarHuella } = require('../huella');
const { huellaDePut } = require('../huellaArchivo');
const { escaparHtml: esc } = require('../escaparHtml');
const { cifrarSobre, descifrarSobre } = require('../cifradoCampo');
const { PutCommand, QueryCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const { docClient } = require('../clients/dynamodb');
const { s3Client } = require('../clients/s3');
const { FirmaService } = require('./FirmaService');
const { PersonaService } = require('./PersonaService');

const DOCUMENTS_TABLE = process.env.DOCUMENTS_TABLE || 'Documents';
const { vigente, documentoVisible } = require('../incidentes-lectura');
const { esRechazado } = require('../casos');
const INCIDENTS_TABLE = process.env.INCIDENTS_TABLE || 'Incidents';
const ACTIVITIES_TABLE = process.env.ACTIVITIES_TABLE || 'Activities';
const almacenamiento = require('../almacenamiento');

class RegistroService {
    constructor() {
        this.personaService = new PersonaService();
    }

    /*
     * `hashSnapshot` se eliminó el 25 de septiembre de 2026. Pasaba un arreglo
     * como segundo argumento de `JSON.stringify`, que no ordena: filtra, en
     * todos los niveles. La huella de un informe del Art. 71 no cubría al
     * accidentado, la gravedad, si fue fatal, los días perdidos ni la causa
     * raíz. La reemplaza `calcularHuella` (lib/huella.js), canónica y
     * versionada. No se había firmado ningún informe con la vieja.
     */

    /**
     * ¿El informe guardado sigue siendo el que se firmó?
     *
     * Descifra el contenido y recalcula la huella con la regla con que se firmó.
     * La huella está calculada sobre el claro, así que no depende de con qué
     * llave esté cifrado hoy: rotar la llave cambia el sobre, no el contenido.
     *
     * @param {object} documento - el elemento de DocumentsTable tal como está
     *        guardado (con `snapshotCifrado` y `huella`), no el que devuelve la
     *        API, que no lleva el sobre.
     */
    static async verificarIntegridad(documento) {
        if (!documento?.snapshotCifrado || !documento?.huella) {
            throw new Error('El documento no tiene contenido firmado que verificar');
        }
        const snapshot = await descifrarSobre(documento.snapshotCifrado);
        return verificarHuella(snapshot, documento.huella);
    }

    /**
     * El contenido del informe de investigación (Art. 71) que se firma.
     *
     * Función pura y aparte a propósito: la prueba de la huella recorre la
     * salida de ESTE constructor, campo por campo, así que un campo que se
     * agregue mañana queda cubierto sin que nadie tenga que acordarse.
     *
     * `nombreCargo` pasa el código del cargo a su nombre en la empresa: el
     * informe lo lee gente, y firmado ya no se corrige.
     */
    static construirSnapshotInvestigacion(incident, { tenantId, obraId, generadoEn, nombreCargo = (c) => c }) {
        return {
            tipoRegistro: 'INVESTIGACION_ACCIDENTE',
            articulos: 'Art. 71',
            tenantId,
            obraId,
            incidentId: incident.incidentId,
            generadoEn,
            afectado: {
                nombreCompleto: incident.afectado?.nombreCompleto || incident.trabajador?.nombre || '',
                rut: incident.afectado?.rut || incident.trabajador?.rut || '',
                cargo: nombreCargo(incident.afectado?.cargo || incident.trabajador?.cargo || ''),
                puestoAlMomentoAccidente: incident.afectado?.puestoAlMomentoAccidente || ''
            },
            accidente: {
                fecha: incident.fecha || null,
                hora: incident.hora || null,
                gravedad: incident.gravedad || 'leve',
                esFatal: incident.esFatal || false,
                diasPerdidos: incident.diasPerdidos || 0,
                direccion: incident.direccionAccidente || incident.centroTrabajo || '',
                descripcion: incident.descripcion || ''
            },
            relatoAccidente: incident.relatoAccidente || '',
            listaHechos: incident.listaHechos || [],
            causasRaiz: incident.causasRaiz || [],
            arbolCausasUrl: incident.arbolCausasUrl || null,
            medidasCorrectivas: incident.medidasCorrectivas || [],
            entrevistados: (incident.entrevistados || []).map((e) => (e?.cargo ? { ...e, cargo: nombreCargo(e.cargo) } : e))
        };
    }

    /**
     * Render HTML del snapshot para persistir en S3 (respaldo fidedigno
     * imprimible). Incluye hash y token de firma para verificacion.
     */
    static renderHtml(snapshot, firma) {
        const ind = snapshot.indicadores || {};
        const filasInc = (snapshot.incidentes || []).map((i) => `
            <tr><td>${esc(i.fecha)}</td><td>${esc(i.tipo)}</td><td>${esc(i.gravedad)}</td>
            <td>${esc(i.descripcion)}</td><td>${esc(i.diasPerdidos)}</td><td>${i.investigacion ? 'Sí' : 'No'}</td></tr>`).join('');
        const filasAct = (snapshot.actividadesPreventivas || []).map((a) => `
            <tr><td>${esc(a.fecha)}</td><td>${esc(a.tipo)}${a.subtipo ? ' / ' + esc(a.subtipo) : ''}</td>
            <td>${esc(a.titulo)}</td><td>${esc(a.totalAsistentes)}</td></tr>`).join('');
        const filasVig = (snapshot.vigilanciaSalud?.personas || []).map((p) => `
            <tr><td>${esc(p.nombre)}</td><td>${esc((p.protocolos || []).join(', '))}</td><td>${esc(p.aptitudLaboral)}</td></tr>`).join('');
        const filasEpp = (snapshot.entregasEpp || []).map((e) => `
            <tr><td>${esc(e.fecha)}</td><td>${esc(e.nombre)}</td><td>${esc(e.items ?? '—')}</td><td>${esc(e.venceEn || '—')}</td></tr>`).join('');
        const filasDoc = (snapshot.documentos || []).map((d) => `
            <tr><td>${esc(d.tipo)}</td><td>${esc(d.titulo)}</td><td>v${esc(d.version)}</td><td>${esc(d.totalFirmas)}</td><td>${esc(d.estado)}</td></tr>`).join('');
        const miper = snapshot.miper || {};

        return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Registro de Actividad Preventiva (Art. 72)</title>
<style>
 body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px;font-size:13px}
 h1{font-size:18px;margin-bottom:4px} h2{font-size:14px;margin-top:24px;border-bottom:1px solid #ccc;padding-bottom:4px}
 table{border-collapse:collapse;width:100%;margin-top:8px} th,td{border:1px solid #ccc;padding:6px;text-align:left;font-size:12px}
 .muted{color:#666;font-size:12px} .firma{margin-top:24px;padding:12px;border:1px solid #999;border-radius:6px;background:#f7f7f7}
 .hash{font-family:monospace;font-size:11px;word-break:break-all}
</style></head><body>
<h1>Registro de Actividad Preventiva</h1>
<div class="muted">Arts. 71-72 DS44 · Documento formal del DO · Generado ${esc(snapshot.generadoEn)}</div>
<div class="muted">Periodo: ${esc(snapshot.periodo?.desde || '—')} a ${esc(snapshot.periodo?.hasta || '—')}</div>

<h2>Indicadores de siniestralidad (Arts. 73-75)</h2>
<table><tr><th>Masa laboral</th><th>Accidentes</th><th>Días perdidos</th><th>T. frecuencia</th><th>T. accidentabilidad</th><th>Siniestralidad</th></tr>
<tr><td>${esc(ind.masaLaboral)}</td><td>${esc(ind.numeroAccidentes)}</td><td>${esc(ind.diasPerdidos)}</td>
<td>${esc(ind.tasaFrecuencia)}</td><td>${esc(ind.tasaAccidentabilidad)}</td><td>${esc(ind.siniestralidad)}</td></tr></table>

<h2>Actividades preventivas (${(snapshot.actividadesPreventivas || []).length})</h2>
<table><tr><th>Fecha</th><th>Tipo</th><th>Título</th><th>Asistentes</th></tr>${filasAct || '<tr><td colspan="4" class="muted">Sin actividades en el periodo.</td></tr>'}</table>

<h2>Vigilancia de la salud (${esc(snapshot.vigilanciaSalud?.enVigilancia || 0)} de ${esc(snapshot.vigilanciaSalud?.totalActivos || 0)})</h2>
<table><tr><th>Persona</th><th>Protocolos</th><th>Aptitud</th></tr>${filasVig || '<tr><td colspan="3" class="muted">Sin personas en vigilancia.</td></tr>'}</table>

<h2>Incidentes / AT / EP (${(snapshot.incidentes || []).length})</h2>
<table><tr><th>Fecha</th><th>Tipo</th><th>Gravedad</th><th>Descripción</th><th>Días perdidos</th><th>Investigación</th></tr>${filasInc || '<tr><td colspan="6" class="muted">Sin incidentes en el periodo.</td></tr>'}</table>

<h2>Entregas de EPP (${(snapshot.entregasEpp || []).length}) · Art. 13</h2>
<table><tr><th>Fecha</th><th>Trabajador</th><th>Ítems</th><th>Vence</th></tr>${filasEpp || '<tr><td colspan="4" class="muted">Sin entregas de EPP en el periodo.</td></tr>'}</table>

<h2>Matriz de Riesgos (MIPER) · Art. 72</h2>
<table><tr><th>Presente</th><th>Versión</th><th>Firmas</th><th>Actualizada</th></tr>
<tr><td>${miper.presente ? 'Sí' : 'No'}</td><td>${esc(miper.version ?? '—')}</td><td>${esc(miper.totalFirmas ?? 0)}</td><td>${esc(miper.actualizadaEn || '—')}</td></tr></table>

<h2>Expediente documental (${(snapshot.documentos || []).length})</h2>
<table><tr><th>Tipo</th><th>Título</th><th>Versión</th><th>Firmas</th><th>Estado</th></tr>${filasDoc || '<tr><td colspan="5" class="muted">Sin documentos en el expediente.</td></tr>'}</table>

<div class="firma">
 <strong>Firma electrónica</strong><br>
 Firmante: ${esc(firma?.personaNombre)} (${esc(firma?.personaRut)})<br>
 Método: ${esc(firma?.metodoValidacion)} · Fecha: ${esc(firma?.fecha)} ${esc(firma?.horario)}<br>
 Token: <span class="hash">${esc(firma?.token)}</span><br>
 Huella del contenido (${esc(snapshot.huella?.alg)}, ${esc(snapshot.huella?.canon)}): <span class="hash">${esc(snapshot.huella?.valor || '')}</span>
</div>
</body></html>`;
    }

    /**
     * Filtra por periodo {desde, hasta} (YYYY-MM-DD inclusive) sobre el campo fecha.
     */
    static enPeriodo(fecha, periodo) {
        if (!fecha) return false;
        const f = String(fecha).slice(0, 10);
        if (periodo?.desde && f < periodo.desde) return false;
        if (periodo?.hasta && f > periodo.hasta) return false;
        return true;
    }

    async consolidarIncidentes({ tenantId, obraId, periodo }) {
        let items = [];
        try {
            const res = await docClient.send(new QueryCommand({
                TableName: INCIDENTS_TABLE,
                IndexName: 'tenantId-fecha-index',
                KeyConditionExpression: 'tenantId = :t',
                ExpressionAttributeValues: { ':t': tenantId }
            }));
            items = res.Items || [];
        } catch (err) {
            // Fallback a Scan si el GSI no existe en el entorno
            const res = await docClient.send(new ScanCommand({ TableName: INCIDENTS_TABLE }));
            items = (res.Items || []).filter(i => i.tenantId === tenantId);
        }
        return items.filter(i =>
            vigente(i) && !esRechazado(i) &&
            (!obraId || i.obraId === obraId) &&
            RegistroService.enPeriodo(i.fecha, periodo)
        );
    }

    async consolidarActividades({ tenantId, obraId, periodo }) {
        let items = [];
        try {
            const res = await docClient.send(new QueryCommand({
                TableName: ACTIVITIES_TABLE,
                IndexName: 'tenantId-index',
                KeyConditionExpression: 'tenantId = :t',
                ExpressionAttributeValues: { ':t': tenantId }
            }));
            items = res.Items || [];
        } catch (err) {
            const res = await docClient.send(new ScanCommand({ TableName: ACTIVITIES_TABLE }));
            items = (res.Items || []).filter(a => a.tenantId === tenantId);
        }
        return items.filter(a =>
            (!obraId || a.obraId === obraId) &&
            RegistroService.enPeriodo(a.fecha || a.createdAt, periodo)
        );
    }

    /**
     * Índice del expediente documental de la obra (MIPER, procedimientos,
     * Reglamento Interno, actas, etc.). A diferencia de actividades/incidentes NO
     * se filtra por periodo: el expediente documental es acumulativo — un
     * procedimiento firmado el año pasado sigue siendo parte de la gestión del
     * riesgo vigente (Art. 72: "toda la información vinculada a la gestión").
     */
    async consolidarDocumentos({ tenantId, obraId }) {
        let items = [];
        try {
            const res = await docClient.send(new QueryCommand({
                TableName: DOCUMENTS_TABLE,
                IndexName: 'tenantId-index',
                KeyConditionExpression: 'tenantId = :t',
                ExpressionAttributeValues: { ':t': tenantId }
            }));
            items = res.Items || [];
        } catch (err) {
            const res = await docClient.send(new ScanCommand({ TableName: DOCUMENTS_TABLE }));
            items = (res.Items || []).filter(d => d.tenantId === tenantId);
        }
        return items.filter(d =>
            (!obraId || d.obraId === obraId || d.clasificacion === 'corporativo') &&
            d.estado !== 'anulado' && documentoVisible(d)
        );
    }

    /**
     * Indicadores de siniestralidad (Arts. 73-75).
     *
     * NOTA (duda experto #5): las formulas exactas y periodicidad que exige la
     * fiscalizacion deben confirmarse. Se usan formulas estandar:
     *   - tasa de frecuencia  = (n accidentes / horas trabajadas) * 1.000.000
     *   - tasa de accidentabilidad = (n accidentes / masa laboral) * 100
     *   - siniestralidad (dias) = (dias perdidos / masa laboral) * 100
     * Horas trabajadas estimadas = masaLaboral * 8 h * 22 dias.
     */
    calcularIndicadores(incidentes, masaLaboral) {
        const masa = parseInt(masaLaboral) || 0;
        const accidentes = incidentes.filter(i => i.tipo === 'accidente');
        const numAccidentes = accidentes.length;
        const diasPerdidos = accidentes.reduce((s, a) => s + (a.diasPerdidos || 0), 0);
        const horasTrabajadas = masa * 8 * 22;

        return {
            masaLaboral: masa,
            numeroAccidentes: numAccidentes,
            diasPerdidos,
            tasaFrecuencia: horasTrabajadas > 0
                ? parseFloat(((numAccidentes / horasTrabajadas) * 1_000_000).toFixed(2)) : 0,
            tasaAccidentabilidad: masa > 0
                ? parseFloat(((numAccidentes / masa) * 100).toFixed(2)) : 0,
            siniestralidad: masa > 0
                ? parseFloat(((diasPerdidos / masa) * 100).toFixed(2)) : 0,
            porTipo: {
                accidentes: incidentes.filter(i => i.tipo === 'accidente').length,
                incidentes: incidentes.filter(i => i.tipo === 'incidente').length,
                condicionesSubestandar: incidentes.filter(i => i.tipo === 'condicion_subestandar').length
            },
            porGravedad: {
                leve: accidentes.filter(a => a.gravedad === 'leve').length,
                grave: accidentes.filter(a => a.gravedad === 'grave').length,
                fatal: accidentes.filter(a => a.gravedad === 'fatal').length
            }
        };
    }

    /**
     * Genera y firma el Registro AT/EP (Arts. 71-72) para un periodo.
     *
     * @param {Object} p
     * @param {string} p.tenantId
     * @param {string} p.obraId
     * @param {{desde?:string, hasta?:string}} p.periodo
     * @param {{personaId:string, pin?:any}} p.firmante  persona que firma el registro
     * @param {'PIN'|'PRESENCIAL'} p.metodo
     * @param {string} [p.firmaManuscrita] dataURL si metodo === 'PRESENCIAL'
     * @param {number} [p.masaLaboral] override; por defecto = personas activas de la obra
     * @param {Object} [p.contexto] { ipAddress, userAgent }
     * @returns {Promise<{documentId, token, hash, snapshot}>}
     */
    /**
     * Consolidación read-model (sin firmar ni persistir) de TODA la información
     * de gestión de riesgo de una obra en un periodo: incidentes, actividades
     * preventivas, entregas de EPP, expediente documental + MIPER, indicadores y
     * vigilancia de la salud. Lo usan tanto el Registro AT/EP firmado (Art. 72)
     * como el Expediente descargable, para que NUNCA diverjan.
     */
    async construirSnapshotConsolidado({ tenantId, obraId, periodo = {}, masaLaboral, generadoEn }) {
        // Informe para la autoridad: obligación legal, incluye a quien tiene el tratamiento bloqueado.
        const personasObra = await this.personaService.listByTenant(tenantId, { obraId, incluirBloqueadas: true }) || [];
        const personasActivas = personasObra.filter(per => per.estado === 'activo');
        let masa = masaLaboral;
        if (masa === undefined || masa === null) masa = personasActivas.length;

        const incidentes = await this.consolidarIncidentes({ tenantId, obraId, periodo });
        const actividades = await this.consolidarActividades({ tenantId, obraId, periodo });
        const documentos = await this.consolidarDocumentos({ tenantId, obraId });
        const indicadores = this.calcularIndicadores(incidentes, masa);

        const personasEnVigilancia = personasActivas.filter(per => per.vigilanciaSalud?.enVigilancia);
        const actividadesPorTipo = actividades.reduce((acc, a) => {
            const key = a.subtipo ? `${a.tipo}:${a.subtipo}` : a.tipo;
            acc[key] = (acc[key] || 0) + 1;
            return acc;
        }, {});

        // Entregas de EPP (Art. 13): evidencia PERSONA-level, no actividades.
        const entregasEpp = [];
        for (const per of personasActivas) {
            for (const ev of (per.evidencias || [])) {
                if (ev.tipo !== 'ENTREGA_EPP') continue;
                if (!RegistroService.enPeriodo(ev.fecha || ev.createdAt || ev.entregadoEn, periodo)) continue;
                entregasEpp.push({
                    personaId: per.personaId,
                    nombre: `${per.nombre} ${per.apellido || ''}`.trim(),
                    fecha: ev.fecha || ev.createdAt || ev.entregadoEn || null,
                    venceEn: ev.venceEn || null,
                    items: Array.isArray(ev.items) ? ev.items.length : (ev.epp?.length || null),
                });
            }
        }

        // Expediente documental: índice de documentos firmados + estado de la MIPER.
        const TIPOS_MIPER = new Set(['MIPER', 'MATRIZ_MIPPER']);
        const documentosIndice = documentos.map(d => ({
            documentId: d.documentId,
            tipo: d.tipo || null,
            titulo: d.titulo || null,
            version: d.version || 1,
            totalFirmas: Array.isArray(d.firmas) ? d.firmas.length : 0,
            estado: d.estado || null,
            actualizadoEn: d.updatedAt || d.createdAt || null,
        }));
        const miperDoc = documentos
            .filter(d => TIPOS_MIPER.has(d.tipo))
            .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))[0] || null;
        const miper = {
            presente: !!miperDoc,
            version: miperDoc?.version || null,
            totalFirmas: miperDoc && Array.isArray(miperDoc.firmas) ? miperDoc.firmas.length : 0,
            actualizadaEn: miperDoc?.updatedAt || miperDoc?.createdAt || null,
        };

        return {
            tenantId,
            obraId,
            periodo,
            generadoEn: generadoEn || new Date().toISOString(),
            indicadores,
            incidentes: incidentes.map(i => ({
                incidentId: i.incidentId || i.id,
                tipo: i.tipo,
                gravedad: i.gravedad || null,
                fecha: i.fecha || null,
                descripcion: i.descripcion || i.titulo || '',
                diasPerdidos: i.diasPerdidos || 0,
                investigacion: i.investigacion ? true : false
            })),
            actividadesPreventivas: actividades.map(a => ({
                activityId: a.activityId || a.id,
                tipo: a.tipo,
                subtipo: a.subtipo || null,
                titulo: a.titulo || '',
                fecha: a.fecha || a.createdAt || null,
                totalAsistentes: (a.asistentes || []).length
            })),
            actividadesPorTipo,
            entregasEpp,
            documentos: documentosIndice,
            miper,
            vigilanciaSalud: {
                enVigilancia: personasEnVigilancia.length,
                totalActivos: personasActivas.length,
                personas: personasEnVigilancia.map(per => ({
                    personaId: per.personaId,
                    nombre: `${per.nombre} ${per.apellido || ''}`.trim(),
                    protocolos: per.vigilanciaSalud?.protocolos || [],
                    aptitudLaboral: per.vigilanciaSalud?.aptitudLaboral || null
                }))
            },
            totales: {
                incidentes: incidentes.length,
                actividades: actividades.length,
                entregasEpp: entregasEpp.length,
                documentos: documentosIndice.length,
                miperVigente: miper.presente,
                enVigilancia: personasEnVigilancia.length
            }
        };
    }

    async generarRegistroATEP(p) {
        const { tenantId, obraId, periodo = {}, firmante, metodo = 'PIN', firmaManuscrita, contexto = {} } = p;

        if (!tenantId) throw new Error('tenantId es requerido');
        if (!obraId) throw new Error('obraId es requerido');
        if (!firmante?.personaId) throw new Error('firmante.personaId es requerido');

        const persona = await this.personaService.getById(firmante.personaId);
        if (!persona) throw new Error('Firmante no encontrado');
        if (persona.tenantId !== tenantId) throw new Error('El firmante no pertenece al tenant');

        const generadoEn = new Date().toISOString();
        const documentId = uuidv4();

        // Snapshot inmutable (read-model). Reusa la MISMA consolidación que el
        // Expediente descargable para que jamás diverjan (lección del punto 4).
        const datos = await this.construirSnapshotConsolidado({
            tenantId, obraId, periodo, masaLaboral: p.masaLaboral, generadoEn,
        });
        const snapshot = {
            tipoRegistro: 'REGISTRO_AT_EP',
            articulos: 'Arts. 71-72',
            ...datos,
        };

        // Primero la huella, sobre el contenido EN CLARO; recién después se
        // cifra para guardar. Al revés, rotar la llave invalidaría la huella de
        // un documento ya firmado (ver lib/huella.js).
        const huella = calcularHuella(snapshot);
        // Sobre propio por informe, no la llave compartida de la empresa: estos
        // informes no se listan descifrados, se verifican de a uno.
        const snapshotCifrado = await cifrarSobre(snapshot);

        // Firma real via FirmaService (PIN valida el PIN del firmante; PRESENCIAL
        // registra firma de tercero). NUNCA firma decorativa.
        const credencial = metodo === 'PIN'
            ? (firmante.pin || {})
            : { firmaManuscrita: firmaManuscrita || null };

        const firma = await FirmaService.crear({
            personaId: persona.personaId,
            tenantId,
            obraId: obraId || null,
            metodo,
            credencial,
            tipoFirma: 'documento',
            referenciaId: documentId,
            referenciaTipo: 'document',
            contexto,
            metadata: { tipoRegistro: 'REGISTRO_AT_EP', obraId, periodo, huella },
            persona
        });

        // Render HTML del snapshot (con hash incluido) y persistir en S3 como
        // respaldo fidedigno imprimible. No es fatal: si S3 falla, el documento
        // firmado + hash siguen en DocumentsTable/SignaturesTable.
        // Registro AT/EP firmado: es evidencia, va al bucket con bloqueo.
        const s3Key = `tenants/${tenantId}/registros/${obraId}/${documentId}.html`;
        let s3Persistido = false;
        let archivoHuella = null;
        try {
            const html = RegistroService.renderHtml({ ...snapshot, huella }, firma);
            // SHA-256 y no el CRC32 por defecto del SDK: es el mismo algoritmo
            // de toda huella de archivo del sistema (H-7), y S3 lo mide al
            // recibir el cuerpo y lo devuelve en la respuesta.
            const escrito = await s3Client.send(new PutObjectCommand({
                Bucket: almacenamiento.bucketDeClave(s3Key),
                Key: s3Key,
                Body: html,
                ContentType: 'text/html; charset=utf-8',
                ChecksumAlgorithm: 'SHA256',
            }));
            archivoHuella = huellaDePut(escrito);
            s3Persistido = true;
        } catch (s3Err) {
            console.error('No se pudo persistir el registro en S3:', s3Err.message);
        }

        // Persistir el documento REGISTRO_AT_EP con firma embebida + hash.
        const document = {
            documentId,
            tenantId,
            obraId,
            clasificacion: 'obra',
            fase: 'hacer',
            tipo: 'REGISTRO_AT_EP',
            tipoDescripcion: 'Registro AT, EP e Incidentes Peligrosos (Arts. 71-72)',
            obligatorio: true,
            titulo: `Registro AT/EP ${periodo?.desde || ''} a ${periodo?.hasta || ''}`.trim(),
            // El contenido firmado va cifrado y una sola vez. Antes iba en claro
            // y DOS veces —`snapshot` y `contenido: JSON.stringify(snapshot)`—,
            // con el RUT del accidentado o la aptitud laboral de cada persona,
            // y las dos copias al índice `tenantId-index` (ALL). `contenido` no
            // lo leía nadie: una copia de más de datos de salud no se protege
            // cifrándola, se protege no teniéndola. La huella se calculó arriba
            // sobre el claro; esto es solo cómo se guarda (lib/huella.js).
            snapshotCifrado,
            huella,
            s3Key: s3Persistido ? s3Key : null,
            archivoHuella,
            firmas: [await FirmaService.toDocumentFirmaFormat(firma)],
            asignaciones: [],
            estado: 'activo',
            version: 1,
            createdBy: persona.personaId,
            creatorName: `${persona.nombre} ${persona.apellido || ''}`.trim(),
            createdAt: generadoEn,
            updatedAt: generadoEn
        };

        await docClient.send(new PutCommand({ TableName: DOCUMENTS_TABLE, Item: document }));

        return { documentId, token: firma.token, hash: huella.valor, huella, s3Key: document.s3Key };
    }

    /**
     * Render HTML del Informe de Investigacion (Art. 71, arbol de causas).
     */
    static renderInvestigacionHtml(snapshot, firma) {
        const af = snapshot.afectado || {};
        const ac = snapshot.accidente || {};
        const hechos = (snapshot.listaHechos || []).map((h) => `<li>${esc(h.descripcion || h)}</li>`).join('');
        const causas = (snapshot.causasRaiz || []).map((c) => `<li>${esc(c.descripcion || c)}</li>`).join('');
        const entrev = (snapshot.entrevistados || []).map((e) => `<li>${esc(e.nombre)} ${e.cargo ? '— ' + esc(e.cargo) : ''} ${e.rut ? '(' + esc(e.rut) + ')' : ''}</li>`).join('');
        const filasMed = (snapshot.medidasCorrectivas || []).map((m) => `
            <tr><td>${esc(m.causaRaiz)}</td><td>${esc(m.medida)}</td><td>${esc(m.responsableNombre)}</td>
            <td>${esc(m.fechaMaxEjecucion)}</td><td>${esc(m.estado || 'pendiente')}</td></tr>`).join('');

        return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Informe de Investigación de Accidente (Art. 71)</title>
<style>
 body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px;font-size:13px}
 h1{font-size:18px;margin-bottom:4px} h2{font-size:14px;margin-top:22px;border-bottom:1px solid #ccc;padding-bottom:4px}
 table{border-collapse:collapse;width:100%;margin-top:8px} th,td{border:1px solid #ccc;padding:6px;text-align:left;font-size:12px}
 .muted{color:#666;font-size:12px} .firma{margin-top:24px;padding:12px;border:1px solid #999;border-radius:6px;background:#f7f7f7}
 .hash{font-family:monospace;font-size:11px;word-break:break-all} dl{display:grid;grid-template-columns:200px 1fr;gap:4px 12px}
 dt{color:#666} ul{margin:6px 0;padding-left:20px}
</style></head><body>
<h1>Informe de Investigación de Accidente / EP</h1>
<div class="muted">Art. 71 DS44 · Metodología Árbol de Causas · Generado ${esc(snapshot.generadoEn)}</div>

<h2>Trabajador afectado</h2>
<dl>
 <dt>Nombre</dt><dd>${esc(af.nombreCompleto || af.nombre)}</dd>
 <dt>RUT</dt><dd>${esc(af.rut)}</dd>
 <dt>Cargo</dt><dd>${esc(af.cargo)}</dd>
 <dt>Puesto al momento</dt><dd>${esc(af.puestoAlMomentoAccidente)}</dd>
</dl>

<h2>Datos del accidente</h2>
<dl>
 <dt>Fecha / hora</dt><dd>${esc(ac.fecha)} ${esc(ac.hora)}</dd>
 <dt>Gravedad</dt><dd>${esc(ac.gravedad)}${ac.esFatal ? ' (fatal)' : ''}</dd>
 <dt>Días perdidos</dt><dd>${esc(ac.diasPerdidos)}</dd>
 <dt>Lugar</dt><dd>${esc(ac.direccion)}</dd>
</dl>
<p>${esc(ac.descripcion)}</p>

<h2>Relato del accidente</h2>
<p>${esc(snapshot.relatoAccidente) || '<span class="muted">Sin relato registrado.</span>'}</p>

<h2>Lista de hechos</h2>
<ul>${hechos || '<li class="muted">Sin hechos registrados.</li>'}</ul>

<h2>Causas raíz</h2>
<ul>${causas || '<li class="muted">Sin causas raíz registradas.</li>'}</ul>
${snapshot.arbolCausasUrl ? `<p class="muted">Diagrama árbol de causas adjunto.</p>` : ''}

<h2>Medidas correctivas</h2>
<table><tr><th>Causa raíz</th><th>Medida</th><th>Responsable</th><th>Plazo</th><th>Estado</th></tr>
${filasMed || '<tr><td colspan="5" class="muted">Sin medidas correctivas.</td></tr>'}</table>

<h2>Entrevistados</h2>
<ul>${entrev || '<li class="muted">Sin entrevistados registrados.</li>'}</ul>

<div class="firma">
 <strong>Firma electrónica</strong><br>
 Firmante: ${esc(firma?.personaNombre)} (${esc(firma?.personaRut)})<br>
 Método: ${esc(firma?.metodoValidacion)} · Fecha: ${esc(firma?.fecha)} ${esc(firma?.horario)}<br>
 Token: <span class="hash">${esc(firma?.token)}</span><br>
 Huella del contenido (${esc(snapshot.huella?.alg)}, ${esc(snapshot.huella?.canon)}): <span class="hash">${esc(snapshot.huella?.valor || '')}</span>
</div>
</body></html>`;
    }

    /**
     * Genera y firma el Informe de Investigacion (Art. 71) de un incidente, y lo
     * persiste como documento INVESTIGACION_ACCIDENTE de la obra (respaldo del
     * Registro maestro Art. 72). Snapshot inmutable + hash + firma real.
     *
     * @param {Object} p { tenantId, obraId, incident, firmante:{personaId,pin}, metodo, firmaManuscrita?, contexto? }
     */
    async generarInformeInvestigacion(p) {
        const { tenantId, obraId, incident, firmante, metodo = 'PIN', firmaManuscrita, contexto = {}, nombreCargo } = p;
        if (!tenantId) throw new Error('tenantId es requerido');
        if (!incident) throw new Error('Incidente no encontrado');
        if (!firmante?.personaId) throw new Error('firmante.personaId es requerido');

        const persona = await this.personaService.getById(firmante.personaId);
        if (!persona) throw new Error('Firmante no encontrado');
        if (persona.tenantId !== tenantId) throw new Error('El firmante no pertenece al tenant');

        const generadoEn = new Date().toISOString();
        const documentId = uuidv4();

        const snapshot = RegistroService.construirSnapshotInvestigacion(incident, { tenantId, obraId, generadoEn, nombreCargo });

        // Primero la huella, sobre el contenido EN CLARO; recién después se
        // cifra para guardar. Al revés, rotar la llave invalidaría la huella de
        // un documento ya firmado (ver lib/huella.js).
        const huella = calcularHuella(snapshot);
        // Sobre propio por informe, no la llave compartida de la empresa: estos
        // informes no se listan descifrados, se verifican de a uno.
        const snapshotCifrado = await cifrarSobre(snapshot);

        const credencial = metodo === 'PIN'
            ? (firmante.pin || {})
            : { firmaManuscrita: firmaManuscrita || null };

        const firma = await FirmaService.crear({
            personaId: persona.personaId,
            tenantId,
            obraId: incident.obraId || null,
            metodo,
            credencial,
            tipoFirma: 'documento',
            referenciaId: documentId,
            referenciaTipo: 'document',
            contexto,
            metadata: { tipoRegistro: 'INVESTIGACION_ACCIDENTE', incidentId: incident.incidentId, huella },
            persona
        });

        // Informe del Art. 71 firmado: evidencia.
        const s3Key = `tenants/${tenantId}/registros/${obraId}/investigaciones/${documentId}.html`;
        let s3Persistido = false;
        let archivoHuella = null;
        try {
            const html = RegistroService.renderInvestigacionHtml({ ...snapshot, huella }, firma);
            // SHA-256 y no el CRC32 por defecto del SDK: es el mismo algoritmo
            // de toda huella de archivo del sistema (H-7), y S3 lo mide al
            // recibir el cuerpo y lo devuelve en la respuesta.
            const escrito = await s3Client.send(new PutObjectCommand({
                Bucket: almacenamiento.bucketDeClave(s3Key),
                Key: s3Key,
                Body: html,
                ContentType: 'text/html; charset=utf-8',
                ChecksumAlgorithm: 'SHA256',
            }));
            archivoHuella = huellaDePut(escrito);
            s3Persistido = true;
        } catch (s3Err) {
            console.error('No se pudo persistir el informe Art.71 en S3:', s3Err.message);
        }

        const document = {
            documentId,
            tenantId,
            obraId,
            clasificacion: 'obra',
            fase: 'hacer',
            tipo: 'INVESTIGACION_ACCIDENTE',
            incidentId: incident.incidentId,
            tipoDescripcion: 'Investigación de Accidente / EP (Art. 71)',
            obligatorio: true,
            titulo: `Informe investigación AT/EP — ${(incident.descripcion || incident.incidentId || '').slice(0, 60)}`,
            // El contenido firmado va cifrado y una sola vez. Antes iba en claro
            // y DOS veces —`snapshot` y `contenido: JSON.stringify(snapshot)`—,
            // con el RUT del accidentado o la aptitud laboral de cada persona,
            // y las dos copias al índice `tenantId-index` (ALL). `contenido` no
            // lo leía nadie: una copia de más de datos de salud no se protege
            // cifrándola, se protege no teniéndola. La huella se calculó arriba
            // sobre el claro; esto es solo cómo se guarda (lib/huella.js).
            snapshotCifrado,
            huella,
            s3Key: s3Persistido ? s3Key : null,
            archivoHuella,
            firmas: [await FirmaService.toDocumentFirmaFormat(firma)],
            asignaciones: [],
            estado: 'activo',
            version: 1,
            createdBy: persona.personaId,
            creatorName: `${persona.nombre} ${persona.apellido || ''}`.trim(),
            createdAt: generadoEn,
            updatedAt: generadoEn
        };

        await docClient.send(new PutCommand({ TableName: DOCUMENTS_TABLE, Item: document }));

        return { documentId, token: firma.token, hash: huella.valor, huella, s3Key: document.s3Key };
    }

    /**
     * CHECK (Fase VERIFICAR): read-model consolidado del periodo.
     *
     * Consolida la evidencia del DO (Arts. 14 y 22.4): indicadores de
     * siniestralidad (Arts. 73-75), investigaciones AT/EP (Art. 71), vigilancia
     * (Art. 67) y un conteo de actividades preventivas. NO firma nada: es solo
     * lectura para que el evaluador registre desviaciones y genere el informe.
     *
     * NOTA (duda experto #7): el calculo del "% medidas ejecutadas" del PTP
     * requiere una fuente de medidas planificadas vs. ejecutadas que aun no se
     * modela explicitamente; se deja como null hasta confirmar el origen.
     */
    async consolidarCheck({ tenantId, obraId, periodo = {} }) {
        if (!tenantId) throw new Error('tenantId es requerido');
        if (!obraId) throw new Error('obraId es requerido');

        const personasObra = await this.personaService.listByTenant(tenantId, { obraId, incluirBloqueadas: true });
        const activos = (personasObra || []).filter(p => p.estado === 'activo');
        const masaLaboral = activos.length;

        const incidentes = await this.consolidarIncidentes({ tenantId, obraId, periodo });
        const actividades = await this.consolidarActividades({ tenantId, obraId, periodo });
        const indicadores = this.calcularIndicadores(incidentes, masaLaboral);

        const enVigilancia = activos.filter(p => p.vigilanciaSalud?.enVigilancia).length;

        // ─── Investigaciones Art. 71 (causas raiz + medidas correctivas) ──────────
        // Obligatorias para incidentes graves/fatales; insumo de CHECK y ACT.
        const requierenInvestigacion = incidentes.filter(i => ['grave', 'fatal'].includes(i.gravedad) || i.esFatal);
        const investigCerradas = requierenInvestigacion.filter(i => i.estado === 'cerrado');
        const investigPendientes = requierenInvestigacion.filter(i => i.estado !== 'cerrado');

        // Medidas correctivas aplanadas desde todas las investigaciones del periodo.
        const hoy = new Date().toISOString().slice(0, 10);
        const medidas = [];
        for (const inc of incidentes) {
            for (const m of (inc.medidasCorrectivas || [])) {
                const estado = m.estado || 'pendiente';
                const cerrada = estado === 'completada' || estado === 'verificada';
                const fechaMax = m.fechaMaxEjecucion ? String(m.fechaMaxEjecucion).slice(0, 10) : null;
                medidas.push({ estado, vencida: !cerrada && !!fechaMax && fechaMax < hoy });
            }
        }

        // Causas raiz recurrentes (misma causa en >=2 incidentes): desviacion sistemica.
        const causaCount = {};
        for (const inc of incidentes) {
            const vistas = new Set();
            for (const c of (inc.causasRaiz || [])) {
                const k = (c.descripcion || '').trim().toLowerCase();
                if (!k || vistas.has(k)) continue;
                vistas.add(k);
                causaCount[k] = (causaCount[k] || 0) + 1;
            }
        }
        const causasRecurrentes = Object.entries(causaCount)
            .filter(([, n]) => n >= 2)
            .map(([descripcion, incidentes]) => ({ descripcion, incidentes }));

        return {
            tenantId,
            obraId,
            periodo,
            generadoEn: new Date().toISOString(),
            masaLaboral,
            indicadores,
            investigacionesATEP: {
                requeridas: requierenInvestigacion.length,
                cerradas: investigCerradas.length,
                pendientes: investigPendientes.length
            },
            medidasCorrectivas: {
                total: medidas.length,
                implementadas: medidas.filter(m => m.estado === 'completada' || m.estado === 'verificada').length,
                verificadas: medidas.filter(m => m.estado === 'verificada').length,
                vencidas: medidas.filter(m => m.vencida).length
            },
            causasRecurrentes,
            vigilancia: {
                enVigilancia,
                totalActivos: masaLaboral
            },
            actividadesPreventivas: {
                total: actividades.length
            },
            cumplimientoPTP: null, // duda experto #7: definir origen de medidas planificadas
            // El umbral de Informe Anual (Art. 52.15) se evalua en el frontend con
            // el tamaño de la entidad (>100 trabajadores con Depto. Prevencion).
            requiereInformeAnual: masaLaboral > 100
        };
    }

    /**
     * EXPEDIENTE consolidado de la obra (Art. 72 inc. 1 — puesta a disposición).
     *
     * A diferencia del Registro AT/EP, NO se firma ni se persiste: es un export
     * on-demand que junta en UN solo documento imprimible TODA la información de
     * gestión del riesgo (indicadores, actividades, EPP, MIPER, expediente
     * documental, incidentes y vigilancia) para entregar a un fiscalizador o al
     * Organismo Administrador de la Ley 16.744. Reusa `construirSnapshotConsolidado`
     * para que refleje exactamente lo mismo que el registro firmado.
     */
    async generarExpediente({ tenantId, obraId, periodo = {}, empresaNombre = null, obraNombre = null, incluirDetalleSalud = false }) {
        if (!tenantId) throw new Error('tenantId es requerido');
        if (!obraId) throw new Error('obraId es requerido');
        const generadoEn = new Date().toISOString();
        const datos = await this.construirSnapshotConsolidado({ tenantId, obraId, periodo, generadoEn });

        // Resguardo de salud (H-15, Arts. 67-68 y Ley 21.719). El expediente NO se
        // bloquea entero: los CONTEOS son estadística y el fiscalizador los necesita,
        // pero el detalle por persona (protocolos, aptitud) es dato sensible de alguien
        // identificable y solo va con `persona.vigilancia_salud`. Se omite por defecto:
        // si una pantalla olvida pedir el permiso, el error debe ser que falte detalle,
        // nunca que se filtre salud. Mismo criterio que lib/documentos-salud.js.
        const titularesSalud = (datos.vigilanciaSalud?.personas || []).map((p) => p.personaId).filter(Boolean);
        if (!incluirDetalleSalud) {
            datos.vigilanciaSalud = {
                ...datos.vigilanciaSalud,
                personas: [],
                detalleOmitido: true,
            };
        }

        const html = RegistroService.renderExpedienteHtml({ ...datos, empresaNombre, obraNombre });
        return { generadoEn, datos, html, titularesSalud, detalleSaludIncluido: Boolean(incluirDetalleSalud) };
    }

    /** Render imprimible del Expediente consolidado (HTML → PDF vía navegador). */
    static renderExpedienteHtml(exp) {
        const ind = exp.indicadores || {};
        const t = exp.totales || {};
        const miper = exp.miper || {};
        const filasInc = (exp.incidentes || []).map((i) => `
            <tr><td>${esc(i.fecha)}</td><td>${esc(i.tipo)}</td><td>${esc(i.gravedad)}</td>
            <td>${esc(i.descripcion)}</td><td>${esc(i.diasPerdidos)}</td><td>${i.investigacion ? 'Sí' : 'No'}</td></tr>`).join('');
        const filasAct = (exp.actividadesPreventivas || []).map((a) => `
            <tr><td>${esc(a.fecha)}</td><td>${esc(a.tipo)}${a.subtipo ? ' / ' + esc(a.subtipo) : ''}</td>
            <td>${esc(a.titulo)}</td><td>${esc(a.totalAsistentes)}</td></tr>`).join('');
        const filasEpp = (exp.entregasEpp || []).map((e) => `
            <tr><td>${esc(e.fecha)}</td><td>${esc(e.nombre)}</td><td>${esc(e.items ?? '—')}</td><td>${esc(e.venceEn || '—')}</td></tr>`).join('');
        const filasDoc = (exp.documentos || []).map((d) => `
            <tr><td>${esc(d.tipo)}</td><td>${esc(d.titulo)}</td><td>v${esc(d.version)}</td><td>${esc(d.totalFirmas)}</td><td>${esc(d.estado)}</td></tr>`).join('');
        const filasVig = (exp.vigilanciaSalud?.personas || []).map((p) => `
            <tr><td>${esc(p.nombre)}</td><td>${esc((p.protocolos || []).join(', '))}</td><td>${esc(p.aptitudLaboral)}</td></tr>`).join('');

        return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Expediente de Prevención de Riesgos</title>
<style>
 body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px;font-size:13px}
 h1{font-size:20px;margin-bottom:2px} h2{font-size:14px;margin-top:26px;border-bottom:2px solid #333;padding-bottom:4px}
 table{border-collapse:collapse;width:100%;margin-top:8px} th,td{border:1px solid #ccc;padding:6px;text-align:left;font-size:12px}
 th{background:#f0f0f0}
 .muted{color:#666;font-size:12px} .kpi{display:inline-block;margin:4px 16px 4px 0}
 .kpi b{font-size:16px} .aviso{margin-top:8px;padding:10px;border:1px solid #999;border-radius:6px;background:#f7f7f7;font-size:12px}
</style></head><body>
<h1>Expediente de Prevención de Riesgos</h1>
<div class="muted">DS44 Art. 72 inc. 1 · Puesta a disposición de entidades fiscalizadoras y del Organismo Administrador (Ley 16.744)</div>
<div class="muted">Empresa: ${esc(exp.empresaNombre || '—')} · Obra: ${esc(exp.obraNombre || exp.obraId)}</div>
<div class="muted">Periodo: ${esc(exp.periodo?.desde || '—')} a ${esc(exp.periodo?.hasta || '—')} · Generado ${esc(exp.generadoEn)}</div>

<h2>Resumen</h2>
<div>
 <span class="kpi">Actividades preventivas <b>${esc(t.actividades ?? 0)}</b></span>
 <span class="kpi">Incidentes / AT / EP <b>${esc(t.incidentes ?? 0)}</b></span>
 <span class="kpi">Entregas de EPP <b>${esc(t.entregasEpp ?? 0)}</b></span>
 <span class="kpi">Documentos del expediente <b>${esc(t.documentos ?? 0)}</b></span>
 <span class="kpi">MIPER vigente <b>${t.miperVigente ? 'Sí' : 'No'}</b></span>
 <span class="kpi">En vigilancia de salud <b>${esc(t.enVigilancia ?? 0)}</b></span>
</div>

<h2>Indicadores de siniestralidad (Arts. 73-75)</h2>
<table><tr><th>Masa laboral</th><th>Accidentes</th><th>Días perdidos</th><th>T. frecuencia</th><th>T. accidentabilidad</th><th>Siniestralidad</th></tr>
<tr><td>${esc(ind.masaLaboral)}</td><td>${esc(ind.numeroAccidentes)}</td><td>${esc(ind.diasPerdidos)}</td>
<td>${esc(ind.tasaFrecuencia)}</td><td>${esc(ind.tasaAccidentabilidad)}</td><td>${esc(ind.siniestralidad)}</td></tr></table>

<h2>Actividades preventivas (${(exp.actividadesPreventivas || []).length})</h2>
<table><tr><th>Fecha</th><th>Tipo</th><th>Título</th><th>Asistentes</th></tr>${filasAct || '<tr><td colspan="4" class="muted">Sin actividades en el periodo.</td></tr>'}</table>

<h2>Entregas de EPP (${(exp.entregasEpp || []).length}) · Art. 13</h2>
<table><tr><th>Fecha</th><th>Trabajador</th><th>Ítems</th><th>Vence</th></tr>${filasEpp || '<tr><td colspan="4" class="muted">Sin entregas de EPP en el periodo.</td></tr>'}</table>

<h2>Matriz de Riesgos (MIPER) · Art. 72</h2>
<table><tr><th>Presente</th><th>Versión</th><th>Firmas</th><th>Actualizada</th></tr>
<tr><td>${miper.presente ? 'Sí' : 'No'}</td><td>${esc(miper.version ?? '—')}</td><td>${esc(miper.totalFirmas ?? 0)}</td><td>${esc(miper.actualizadaEn || '—')}</td></tr></table>

<h2>Expediente documental (${(exp.documentos || []).length})</h2>
<table><tr><th>Tipo</th><th>Título</th><th>Versión</th><th>Firmas</th><th>Estado</th></tr>${filasDoc || '<tr><td colspan="5" class="muted">Sin documentos en el expediente.</td></tr>'}</table>

<h2>Vigilancia de la salud (${esc(exp.vigilanciaSalud?.enVigilancia || 0)} de ${esc(exp.vigilanciaSalud?.totalActivos || 0)})</h2>
${exp.vigilanciaSalud?.detalleOmitido
    ? `<p class="muted">El detalle por persona (protocolos y aptitud laboral) <strong>no se incluye en esta copia</strong>:
       es dato sensible de salud y requiere el permiso de vigilancia de la salud. Los totales de arriba sí
       corresponden al periodo. Para obtenerlo, solicítelo a quien tenga ese permiso.</p>`
    : `<table><tr><th>Persona</th><th>Protocolos</th><th>Aptitud</th></tr>${filasVig || '<tr><td colspan="3" class="muted">Sin personas en vigilancia.</td></tr>'}</table>`}

<h2>Incidentes / AT / EP (${(exp.incidentes || []).length})</h2>
<table><tr><th>Fecha</th><th>Tipo</th><th>Gravedad</th><th>Descripción</th><th>Días perdidos</th><th>Investigación</th></tr>${filasInc || '<tr><td colspan="6" class="muted">Sin incidentes en el periodo.</td></tr>'}</table>

<div class="aviso">
 <strong>Nota:</strong> este expediente es una consolidación generada bajo demanda para su puesta a disposición.
 Cada firma, evidencia y versión de documento aquí resumida permanece almacenada de forma íntegra y trazable
 en el sistema (registro inmutable de firmas con hash verificable). Los <em>Registros AT/EP</em> firmados
 aparecen en el expediente documental con su recuento de firmas.
</div>
</body></html>`;
    }
}

module.exports = { RegistroService };
