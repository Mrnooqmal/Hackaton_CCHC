import { itemFuf } from '../utils/fuf';
import { type CompletitudAmbito, type RequisitoFuf } from '../utils/completitud';

export type FaseDeming = 'plan' | 'hacer' | 'verificar' | 'actuar';

const FASE_FUF: Record<FaseDeming, string> = {
    plan: 'PLAN', hacer: 'DO', verificar: 'CHECK', actuar: 'ACT',
};

/**
 * Requisitos de una fase, tomados de la evaluación del ámbito.
 *
 * Se exporta para que el stepper y esta lista muestren EL MISMO número: dos
 * formas de contar la misma fase en la misma pantalla es justo lo que este
 * módulo vino a eliminar.
 */
export function requisitosDeFase(completitud: CompletitudAmbito | null, fase: FaseDeming): RequisitoFuf[] {
    if (!completitud) return [];
    const objetivo = FASE_FUF[fase];
    return completitud.requisitos
        .filter((r) => r.item != null && itemFuf(r.item)?.fase === objetivo)
        .sort((a, b) => (a.item || 0) - (b.item || 0));
}

/** Avance de la fase con las reglas del motor: lo excluido no penaliza y
 *  `Parcial` cuenta medio. */
export function resumenDeFase(requisitos: RequisitoFuf[]) {
    const exigibles = requisitos.filter(
        (r) => r.estado !== 'NoAplica' && r.estado !== 'FueraDeAlcance');
    const puntaje = exigibles.reduce(
        (n, r) => n + (r.estado === 'Cumplido' ? 1 : r.estado === 'Parcial' ? 0.5 : 0), 0);
    return {
        exigibles: exigibles.length,
        cumplidos: exigibles.filter((r) => r.estado === 'Cumplido').length,
        excluidos: requisitos.length - exigibles.length,
        progreso: exigibles.length > 0 ? Math.round((puntaje / exigibles.length) * 100) : 0,
    };
}
