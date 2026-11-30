import { incidentsApi } from '../api/client';

const REINTENTO_ADJUNTAR_MS = 400;

export interface ResultadoSubidaFotos {
    claves: string[];
    fallidas: number;
}

export interface ResultadoFotosDelCaso {
    adjuntas: string[];
    sinAdjuntar: number;
}

export async function subirFotosAS3(incidentId: string, fotos: File[]): Promise<ResultadoSubidaFotos> {
    const claves: string[] = [];
    let fallidas = 0;
    for (const file of fotos) {
        try {
            const urlResponse = await incidentsApi.uploadEvidence({ archivo: file, fileName: file.name, fileType: file.type, incidentId });
            if (!urlResponse.success || !urlResponse.data) { fallidas++; continue; }
            const subida = await fetch(urlResponse.data.uploadUrl, { method: 'PUT', body: file, headers: urlResponse.data.uploadHeaders });
            if (subida.ok) claves.push(urlResponse.data.s3Key);
            else fallidas++;
        } catch (error) {
            console.error('Error subiendo archivo:', error);
            fallidas++;
        }
    }
    return { claves, fallidas };
}

export async function subirYAdjuntarFotos(incidentId: string, fotos: File[]): Promise<ResultadoFotosDelCaso> {
    const { claves, fallidas } = await subirFotosAS3(incidentId, fotos);
    let sinAdjuntar = fallidas;
    let adjuntas: string[] = [];
    if (claves.length > 0) {
        try {
            let adjunto = await incidentsApi.agregarEvidencias(incidentId, claves);
            if (!adjunto.success && adjunto.codigo === 'CONFLICTO') {
                await new Promise((resolver) => setTimeout(resolver, REINTENTO_ADJUNTAR_MS));
                adjunto = await incidentsApi.agregarEvidencias(incidentId, claves);
            }
            if (adjunto.success) adjuntas = claves;
            else sinAdjuntar += claves.length;
        } catch {
            sinAdjuntar += claves.length;
        }
    }
    return { adjuntas, sinAdjuntar };
}
