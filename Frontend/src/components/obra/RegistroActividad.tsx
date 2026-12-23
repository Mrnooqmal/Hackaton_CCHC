import { useState } from 'react';
import type { Activity } from '../../api/activities.api';
import type { Document } from '../../api/documents.api';
import { obrasApi } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { fechaCorta } from '../../utils/fechaCorta';
import { incidenteAbierto } from '../../utils/incidentes';
import { abrirHtmlEnPestana, htmlRegistroATEP } from '../../utils/informesHtml';
import { plural } from '../../utils/plural';
import FirmarConPin from './FirmarConPin';
import { Renglon, Ver } from './Renglon';

type Caso = Parameters<typeof incidenteAbierto>[0] & { fecha?: string };

const cuantosIncidentes = (casos: Caso[]) => {
    if (casos.length === 0) return 'Sin incidentes';
    const abiertos = casos.filter(incidenteAbierto).length;
    return plural(casos.length, 'incidente', 'incidentes') + (abiertos > 0 ? `, ${plural(abiertos, 'abierto', 'abiertos')}` : '');
};

/** Registro del Art. 72: se firma el del año en curso, con los mismos datos que consolida el servidor. */
export default function RegistroActividad({ obraId, tenantId, obraNombre, incidentes, actividades, documentos, onVerIncidentes, onFirmado }: {
    obraId: string;
    tenantId?: string;
    obraNombre?: string;
    incidentes: Caso[];
    actividades: Activity[];
    documentos: Document[];
    onVerIncidentes: () => void;
    onFirmado: () => void | Promise<void>;
}) {
    const { user } = useAuth();
    const [firmando, setFirmando] = useState(false);
    const [generando, setGenerando] = useState(false);
    const [error, setError] = useState('');
    const [imprimible, setImprimible] = useState<string | null>(null);

    const anio = String(new Date().getFullYear());
    const delAnio = (fecha?: string) => String(fecha || '').startsWith(anio);
    const casos = incidentes.filter((i) => delAnio(i.fecha));
    const hechas = actividades.filter((a) => delAnio(a.fecha || a.createdAt)).length;
    const ultimo = documentos.filter((d) => d.tipo === 'REGISTRO_AT_EP' && delAnio(d.createdAt)).map((d) => d.createdAt || '').sort().at(-1);

    const firmar = async (pin: string) => {
        if (!user?.personaId) throw new Error('No se pudo identificar a quien firma. Vuelve a iniciar sesión.');
        const res = await obrasApi.generarRegistroATEP(obraId, {
            periodo: { desde: `${anio}-01-01`, hasta: `${anio}-12-31` },
            firmante: { personaId: user.personaId, pin },
            metodo: 'PIN',
        });
        if (!res.success || !res.data) throw new Error(res.error || 'No se pudo generar el registro. Verifica tu PIN.');
        const html = htmlRegistroATEP({ obraNombre, incidentes: casos, firmante: `${user.nombre} ${user.apellido || ''}`.trim() });
        // Si el navegador bloquea la pestaña, queda el enlace «Abrir» en el renglón.
        setImprimible(html);
        abrirHtmlEnPestana(html);
        try { await onFirmado(); } catch (e) { console.warn('No se pudo actualizar la obra:', e); }
    };

    const abrirExpediente = async () => {
        if (!tenantId) return;
        setGenerando(true);
        setError('');
        const res = await obrasApi.abrirExpediente(obraId, tenantId);
        setGenerando(false);
        if (!res.ok) setError(res.error || 'No se pudo generar el expediente. Inténtalo de nuevo.');
    };

    return (
        <>
            <div className="pm-lista">
                <Renglon amplio titulo={`Registro ${anio}`} articulo="Art. 72"
                    dato={`${plural(hechas, 'actividad', 'actividades')} · ${cuantosIncidentes(casos)}`}
                    nota={ultimo ? <span className="pm-bien">Firmado por última vez el {fechaCorta(ultimo)}</span> : 'Todavía no se ha firmado'}>
                    {imprimible && <Ver texto="Abrir" que="el registro firmado" onClick={() => abrirHtmlEnPestana(imprimible)} />}
                    <button type="button" className="ob-btn pm-principal" onClick={() => setFirmando(true)}>Firmar y exportar</button>
                </Renglon>
                <Renglon amplio titulo="Expediente para fiscalización" articulo="Art. 72 inc. 1" falta={!!error}
                    dato={error || 'Toda la gestión preventiva de la obra en un documento, sin firma'}>
                    <button type="button" className="ob-btn" aria-label="Generar expediente" disabled={generando || !tenantId} onClick={abrirExpediente}>
                        {generando ? 'Generando…' : 'Generar'}
                    </button>
                </Renglon>
                <Renglon titulo="Incidentes de la obra" articulo="Art. 73" dato={cuantosIncidentes(incidentes)}>
                    <Ver que="incidentes" onClick={onVerIncidentes} />
                </Renglon>
            </div>
            {firmando && (
                <FirmarConPin titulo="Firmar y exportar" subtitulo={`Registro ${anio} · Art. 72`} accion="Firmar y exportar" onFirmar={firmar} onCerrar={() => setFirmando(false)}>
                    Firmas el registro con {plural(hechas, 'actividad', 'actividades')} y {plural(casos.length, 'incidente', 'incidentes')} del
                    año, y declaras haberlos revisado. Se abre en otra pestaña, lista para imprimir o guardar como PDF.
                </FirmarConPin>
            )}
        </>
    );
}
