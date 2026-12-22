// Constancia de difusión de un documento (DS 44).
//
// El decreto no se conforma con que el documento exista: exige informarlo a
// quienes corresponde. El Art. 7 inc. 9 lo pide para la MIPER, el Art. 8 inc. 3
// para el Programa de Trabajo Preventivo y el Art. 57 inc. 2 para el Reglamento
// Interno, este último además con 30 días de anticipación a su entrada en
// vigencia.
//
// La plataforma no redacta ninguno de esos documentos. Lo que sí puede afirmar
// sin abrir el archivo es a quién se le informó y cuándo, y eso es exactamente
// lo que el fiscalizador pide ver.

import type { Document, DocumentDifusion } from '../api/documents.api';

/** Días de anticipación que el Art. 57 inc. 2 exige para el Reglamento Interno. */
export const DIAS_ANTICIPACION_REGLAMENTO = 30;

/** La difusión más reciente del documento, o null si nunca se difundió. */
export function ultimaDifusion(doc?: Pick<Document, 'difusiones'> | null): DocumentDifusion | null {
    const lista = doc?.difusiones;
    if (!Array.isArray(lista) || lista.length === 0) return null;
    return [...lista].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0];
}

/** Total de personas informadas en la última difusión. Solo las automáticas
 *  cuentan personas: una constancia declarada registra un destinatario, no una
 *  nómina, y sumar cero ahí diría que no se informó a nadie. */
export function totalInformados(dif?: DocumentDifusion | null): number {
    if (!dif) return 0;
    const t = dif.totales;
    return (t?.mando || 0) + (t?.representantes || 0) + (t?.firmantes || 0);
}

export const DESTINATARIO_LABEL: Record<string, string> = {
    PersonaTrabajadora: 'Personas trabajadoras',
    ComiteParitario: 'Comité Paritario',
    DelegadoSST: 'Delegado de SST',
    OrganizacionSindical: 'Organizaciones sindicales',
    LineaMando: 'Línea de mando',
    DepartamentoPrevencion: 'Departamento de Prevención',
};

export const MEDIO_LABEL: Record<string, string> = {
    Correo: 'Correo electrónico',
    Entrega: 'Entrega en mano',
    Plataforma: 'Plataforma',
    Otro: 'Otro medio',
};

/**
 * Cómo se describe una constancia, sea automática o declarada.
 *
 * Las dos formas conviven en `difusiones[]` y no se describen igual: la
 * automática informó a una nómina, la manual a un destinatario tipificado por un
 * medio. Contarle personas a una constancia manual daría "informado a 0", que es
 * lo contrario de lo que dice.
 */
export function descripcionDifusion(dif?: DocumentDifusion | null): { texto: string; titulo: string } | null {
    if (!dif) return null;
    const fecha = String(dif.fecha).slice(0, 10);
    if (dif.origen === 'manual') {
        const quien = DESTINATARIO_LABEL[dif.destinatarioTipo || ''] || dif.destinatarioTipo || 'destinatario';
        const medio = MEDIO_LABEL[dif.medio || ''] || dif.medio || null;
        return {
            texto: `Informado a ${quien} el ${fecha}`,
            titulo: `Constancia declarada${medio ? ` · ${medio}` : ''}${dif.observacion ? ` · ${dif.observacion}` : ''}`,
        };
    }
    const t = dif.totales;
    return {
        texto: `Informado a ${totalInformados(dif)} el ${fecha}`,
        titulo: `Informado el ${fecha} · ${t?.mando || 0} de la línea de mando, ${t?.representantes || 0} representantes, ${t?.firmantes || 0} firmantes`,
    };
}
