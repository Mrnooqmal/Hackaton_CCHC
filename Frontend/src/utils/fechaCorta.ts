/** «3 mar 2028». Una fecha sin hora (YYYY-MM-DD) se lee al mediodía: a medianoche UTC sería el día anterior en Chile. */
export const fechaCorta = (iso?: string | null): string => (iso
    ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'Sin fecha');
