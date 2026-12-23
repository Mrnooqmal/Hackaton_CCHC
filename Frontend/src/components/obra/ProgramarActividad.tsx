import { useState } from 'react';
import { mensajeDeError } from '../../api/client';
import { activitiesApi } from '../../api/activities.api';
import type { Worker } from '../../api/workers.api';
import { hoyISO } from '../../utils/seguimientoActividad';
import { Drawer, Select } from '../ui';

export interface ActividadPorProgramar {
    tipo: 'SIMULACRO' | 'CAPACITACION';
    titulo: string;
    /** De una capacitación: el que pide el requisito que va a acreditar. */
    subtipo?: string;
}

/** Programa el simulacro o la capacitación que acredita un requisito, sin salir de la obra. */
export default function ProgramarActividad({ actividad, tenantId, obraId, personas, nombreCargo, onCerrar, onListo }: {
    actividad: ActividadPorProgramar;
    tenantId: string;
    obraId: string;
    personas: Worker[];
    nombreCargo: (codigo?: string | null) => string;
    onCerrar: () => void;
    onListo: () => void | Promise<void>;
}) {
    const [titulo, setTitulo] = useState(actividad.titulo);
    const [fecha, setFecha] = useState(hoyISO());
    const [relatorId, setRelatorId] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const programar = async () => {
        setError(null);
        if (!titulo.trim()) { setError('Escribe un título.'); return; }
        if (!fecha) { setError('Indica la fecha.'); return; }
        if (!relatorId) { setError('Elige quién la dirige.'); return; }
        setGuardando(true);
        try {
            const res = await activitiesApi.create({
                tipo: actividad.tipo, subtipo: actividad.subtipo, titulo: titulo.trim(), fecha, relatorId, obraId, tenantId,
            } as unknown as Parameters<typeof activitiesApi.create>[0]);
            if (!res.success) throw new Error(res.error || 'No se pudo programar la actividad.');
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo programar la actividad.'));
            setGuardando(false);
            return;
        }
        // Ya quedó programada: que falle refrescar la lista no es motivo para reintentar.
        try { await onListo(); } catch (e) { console.warn('No se pudo actualizar la lista:', e); }
        onCerrar();
    };

    return (
        <Drawer
            isOpen
            onClose={guardando ? () => undefined : onCerrar}
            title={actividad.tipo === 'SIMULACRO' ? 'Programar simulacro' : 'Programar capacitación'}
            subtitle={actividad.titulo}
            width={560}
            footer={(
                <>
                    <p className={`sf-pie ce-pie${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>{error}</p>
                    <button type="button" className="btn btn-ghost" onClick={onCerrar} disabled={guardando}>Cancelar</button>
                    <button type="button" className="btn btn-primary" onClick={programar} disabled={guardando}>{guardando ? 'Programando…' : 'Programar'}</button>
                </>
            )}
        >
            <div className="ce-form">
                <p className="ce-falta">Cuenta como hecha cuando los asistentes firman su asistencia.</p>
                <div className="ce-renglones ce-renglones--primero">
                    <label className="ce-renglon ce-renglon--alto">
                        <span className="ce-renglon__texto"><strong>Título</strong></span>
                        <input className="form-input" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
                    </label>
                    <label className="ce-renglon">
                        <span className="ce-renglon__texto"><strong>Fecha</strong></span>
                        <input type="date" className="form-input ce-fecha" value={fecha} onChange={(e) => setFecha(e.target.value)} />
                    </label>
                    <div className="ce-renglon ce-renglon--alto">
                        <span className="ce-renglon__texto"><strong>Relator</strong><small>Quien dirige la actividad.</small></span>
                        <Select
                            ariaLabel="Relator"
                            placeholder="Elige a una persona de la obra"
                            searchable
                            value={relatorId}
                            onChange={setRelatorId}
                            options={personas.map((w) => ({
                                value: w.personaId,
                                label: `${w.nombre} ${w.apellido || ''}`.trim(),
                                description: nombreCargo(w.cargo) || undefined,
                            }))}
                        />
                    </div>
                </div>
            </div>
        </Drawer>
    );
}
