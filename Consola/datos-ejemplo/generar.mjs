#!/usr/bin/env node
// Invented data for `node servidor-local.mjs --ejemplo`. See docs/consola-app.md, section 4.
//
//   node datos-ejemplo/generar.mjs
//
// Agregados and ticket deadlines come from the same Backend code that produces them in Lambda.

import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const requerir = createRequire(fileURLToPath(new URL('../../Backend/package.json', import.meta.url)));
const agregados = requerir('./lib/consola/agregados.js');
const plazos = requerir('./lib/soporte/plazos.js');

export const CALCULADO_EL = '2026-12-01T06:10:00.000Z';
const DIA = 86400000;

function azar(semilla) {
    let s = semilla >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const antes = (dias, hora = 10) => new Date(Date.parse(CALCULADO_EL) - dias * DIA + (hora - 6) * 3600000).toISOString();

function empresa({ semilla, tenantId, nombre, ficha, personas, obras, meses, cumplimiento, accidentes, cargas, pendientes }) {
    const r = azar(semilla);
    const dias = meses * 30;
    const listaPersonas = Array.from({ length: personas }, (_, i) => {
        const rol = i === 0 ? 'admin' : i < 4 ? 'prevencionista' : i < 9 ? 'supervisor' : 'trabajador';
        const pendiente = i >= personas - pendientes;
        return {
            rol,
            estado: 'activo',
            createdAt: antes(Math.floor(r() * dias) + 1),
            ultimoAcceso: pendiente || r() < 0.18 ? null : antes(Math.floor(r() * 20), 8 + Math.floor(r() * 9)),
            activacionPendiente: pendiente,
            tieneCorreo: pendiente && r() < 0.6,
            correoSuprimido: false,
            claveInicialVence: pendiente ? antes(-Math.floor(r() * 12) + 3) : null,
        };
    });
    const listaObras = obras.map((o, i) => ({ obraId: `obra-${tenantId}-${i + 1}`, estado: 'activa', dotacionDeclarada: o }));
    const registros = (n, horas = [8, 18]) => Array.from({ length: n }, () => ({
        createdAt: antes(Math.floor(r() * dias), horas[0] + Math.floor(r() * (horas[1] - horas[0]))),
    }));
    const porObra = Object.fromEntries(listaObras.map((o, i) => {
        const exigibles = 60 + i * 25;
        const cumplidos = Math.round(exigibles * cumplimiento[i]);
        return [o.obraId, { cumplidos, exigibles, progreso: Math.round((cumplidos / exigibles) * 100) }];
    }));
    return agregados.agregadoDeEmpresa({
        empresa: { tenantId, nombre, cantidadTrabajadores: ficha, createdAt: antes(dias + 5) },
        personas: listaPersonas,
        obras: listaObras,
        registros: {
            SIGNATURES_TABLE: registros(personas * 6, [7, 19]),
            DOCUMENTS_TABLE: registros(personas * 2),
            ACTIVITIES_TABLE: registros(Math.round(personas * 1.5)),
            SURVEYS_TABLE: registros(Math.round(personas / 3)),
            INCIDENTS_TABLE: registros(accidentes * 4 + 3),
            SIGNATURE_REQUESTS_TABLE: registros(personas),
        },
        incidentes: [
            ...Array.from({ length: accidentes }, (_, i) => ({ tipo: 'accidente', gravedad: i % 3 === 0 ? 'grave' : 'leve', diasPerdidos: 2 + (i % 4) * 3 })),
            ...Array.from({ length: accidentes * 3 + 3 }, () => ({ tipo: 'hallazgo' })),
        ],
        cumplimiento: {
            empresa: { cumplidos: Math.round(40 * cumplimiento[0]), exigibles: 40 },
            obras: porObra,
        },
        cargas: cargas.map((c, i) => ({
            creadaEn: antes(dias - i * 20), estado: 'completada', total: c, creadas: c - (i % 2), fallidas: i % 2, enviarCorreo: i % 2 === 0,
        })),
        eventos: Array.from({ length: pendientes * 2 }, () => ({ operacion: 'credencial.enlace_activacion', en: antes(Math.floor(r() * 30)) })),
        calculadoEl: CALCULADO_EL,
    });
}

export function generarAgregados() {
    const empresas = [
        empresa({ semilla: 11, tenantId: 'ejemplo-andes', nombre: 'Constructora Andes (ejemplo)', ficha: 140, personas: 64, obras: [80, 45, 22], meses: 5, cumplimiento: [0.86, 0.74, 0.31], accidentes: 2, cargas: [40, 12], pendientes: 6 }),
        empresa({ semilla: 23, tenantId: 'ejemplo-litoral', nombre: 'Obras del Litoral (ejemplo)', ficha: 60, personas: 31, obras: [38, null], meses: 3, cumplimiento: [0.62, 0.55], accidentes: 1, cargas: [25], pendientes: 9 }),
        empresa({ semilla: 37, tenantId: 'ejemplo-cumbre', nombre: 'Ingeniería Cumbre (ejemplo)', ficha: null, personas: 12, obras: [null], meses: 1, cumplimiento: [0.2], accidentes: 0, cargas: [], pendientes: 4 }),
    ];
    const licencias = [
        { estado: 'usada', expiresAt: antes(-30) }, { estado: 'usada', expiresAt: antes(-10) },
        { estado: 'usada', expiresAt: antes(-60) }, { estado: 'vigente', expiresAt: antes(-9) },
        { estado: 'vigente', expiresAt: antes(10) },
    ];
    return { global: agregados.agregadoGlobal(empresas, CALCULADO_EL, licencias), empresas };
}

function ticket(n, { tenantId, empresa, bloqueo, alcance, mensaje, diasAtras, estado, rol, ruta }) {
    const recibidoEl = antes(diasAtras, 11);
    const prioridad = plazos.prioridadDe({ bloqueo, alcance });
    const compromiso = plazos.compromisosDe(prioridad, recibidoEl);
    return {
        ticketId: `ejemplo-ticket-${n}`,
        tenantId,
        empresa,
        personaId: `ejemplo-persona-${n}`,
        mensaje,
        capturaClave: null,
        bloqueo,
        alcance,
        prioridad,
        recibidoEl,
        venceRespuesta: compromiso.venceRespuesta,
        venceResolucion: compromiso.venceResolucion,
        fueraDeCalendario: compromiso.fueraDeCalendario,
        estado,
        cerradoEl: estado === 'resuelto' ? antes(diasAtras - 1, 16) : null,
        contexto: { ruta, obraId: null, version: 'ejemplo', conSenal: true, dispositivo: 'Navegador de ejemplo', ip: '192.0.2.10', rol },
    };
}

export function generarTickets() {
    return [
        ticket(1, { tenantId: 'ejemplo-andes', empresa: 'Constructora Andes (ejemplo)', bloqueo: 'nadie_trabaja', alcance: 'obra_completa', estado: 'recibido', diasAtras: 0, rol: 'supervisor', ruta: '/my-signatures', mensaje: 'Mensaje de ejemplo: en la obra nadie puede abrir la lista de firmas desde esta mañana.' }),
        ticket(2, { tenantId: 'ejemplo-litoral', empresa: 'Obras del Litoral (ejemplo)', bloqueo: 'funcion_caida', alcance: 'varias_personas', estado: 'en_curso', diasAtras: 2, rol: 'prevencionista', ruta: '/documents-repository', mensaje: 'Mensaje de ejemplo: al subir un documento se queda cargando y no termina.' }),
        ticket(3, { tenantId: 'ejemplo-andes', empresa: 'Constructora Andes (ejemplo)', bloqueo: 'con_rodeo', alcance: 'solo_yo', estado: 'recibido', diasAtras: 4, rol: 'trabajador', ruta: '/incidents/reportar', mensaje: 'Mensaje de ejemplo: el dictado no toma la voz, pero puedo escribir el reporte a mano.' }),
        ticket(4, { tenantId: 'ejemplo-cumbre', empresa: null, bloqueo: 'sin_falla', alcance: null, estado: 'resuelto', diasAtras: 9, rol: 'admin', ruta: '/personas/carga-masiva', mensaje: 'Mensaje de ejemplo: ¿se puede cargar la planilla con los cargos en otra columna?' }),
    ];
}

export function generarSalud() {
    const bloques = (stage, conAviso) => ({
        vigilancia: { estado: 'bien', detalle: 'El tópico de alarmas tiene una suscripción confirmada.', destinos: ['correo de ejemplo (confirmado)'] },
        alarmas: {
            estado: 'bien',
            detalle: '6 alarmas, ninguna en ALARM.',
            items: [
                { nombre: `errores-api-${stage}`, metrica: 'AWS/ApiGateway 5xx', estado: 'OK', salud: 'bien' },
                { nombre: `fallos-dependencia-${stage}`, metrica: 'BuildAndServe FallosDependencia', estado: 'INSUFFICIENT_DATA', salud: 'nose' },
                { nombre: `cola-carga-masiva-${stage}`, metrica: 'AWS/SQS ApproximateAgeOfOldestMessage', estado: 'OK', salud: 'bien' },
            ],
        },
        api: { estado: 'bien', detalle: `api${stage === 'dev' ? '-dev' : ''}.ejemplo responde 200 en 180 ms.` },
        version: { estado: 'bien', detalle: 'Desplegado hace 2 días.', estadoStack: 'UPDATE_COMPLETE', commit: '0000000 (ejemplo)' },
        techo: { estado: conAviso ? 'aviso' : 'bien', detalle: conAviso ? '487 de 500 recursos, quedan 13' : '471 de 500 recursos, quedan 29' },
        nocturnos: {
            estado: conAviso ? 'aviso' : 'bien',
            detalle: conAviso ? 'Un proceso no corrió en las últimas 24 h.' : 'Todos corrieron en su período.',
            items: [
                { fn: 'retencionDiaria', queHace: 'Plan de retención y bloqueos de S3', critico: true, salud: 'bien', nota: 'hace 5 h' },
                { fn: 'agregadosDiarios', queHace: 'Agregados de la consola', critico: false, salud: conAviso ? 'aviso' : 'bien', nota: conAviso ? 'hace 31 h' : 'hace 5 h' },
            ],
        },
        colas: { estado: 'bien', detalle: 'Sin mensajes atascados.', items: [{ cola: `carga-masiva-${stage}`, esperando: 0, enVuelo: 0 }] },
        metricas: { estado: 'bien', detalle: 'Sin incidencias propias.', horas: 24, items: [{ metrica: 'FallosDependencia', total: 0 }, { metrica: 'CorreoNoEnviado', total: 0 }] },
        lambda: { estado: 'bien', detalle: 'Ninguna función con errores.', items: [] },
    });
    return {
        generadoEl: CALCULADO_EL,
        estado: 'aviso',
        ambientes: [
            { stage: 'prod', estado: 'bien', bloques: bloques('prod', false) },
            { stage: 'dev', estado: 'aviso', bloques: bloques('dev', true) },
        ],
        certificados: {
            estado: 'bien',
            detalle: 'Ningún certificado vence en los próximos 30 días.',
            items: [{ nombres: ['ejemplo.invalid', '*.ejemplo.invalid'], estado: 'ISSUED', dias: 74, salud: 'bien', enUso: true }],
        },
        frontend: {
            prod: { estado: 'bien', detalle: 'Responde 200 en 95 ms.', url: 'https://ejemplo.invalid' },
            dev: { estado: 'bien', detalle: 'Responde 200 en 110 ms.', url: 'https://dev.ejemplo.invalid' },
        },
    };
}

const escribir = (nombre, datos) => writeFileSync(new URL(nombre, import.meta.url), `${JSON.stringify(datos, null, 2)}\n`);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    escribir('agregados.json', generarAgregados());
    escribir('tickets.json', generarTickets());
    escribir('salud.json', generarSalud());
    console.log('Datos de ejemplo escritos en Consola/datos-ejemplo/.');
}
