/** El borrador de una encuesta mientras se crea: sus preguntas y qué les falta. */
import type { CreateSurveyQuestion, SurveyQuestionType } from '../api/client';

export interface PreguntaBorrador {
    id: string;
    titulo: string;
    descripcion: string;
    conDescripcion: boolean;
    tipo: SurveyQuestionType;
    /** Se conservan al cambiar de tipo, por si se vuelve. */
    opciones: { id: string; texto: string }[];
    escalaMax: number;
    required: boolean;
}

/** El id del campo con el título de una pregunta, para llevar el foco ahí. */
export const idTitulo = (preguntaId: string) => `pregunta-${preguntaId}-titulo`;

const nuevoId = () => Math.random().toString(36).substring(2, 10);

export const nuevaOpcion = (texto = '') => ({ id: nuevoId(), texto });

export const nuevaPregunta = (): PreguntaBorrador => ({
    id: nuevoId(), titulo: '', descripcion: '', conDescripcion: false, tipo: 'multiple',
    opciones: [nuevaOpcion(), nuevaOpcion()], escalaMax: 5, required: true,
});

export const aDuplicar = (p: PreguntaBorrador): PreguntaBorrador =>
    ({ ...p, id: nuevoId(), opciones: p.opciones.map((o) => nuevaOpcion(o.texto)) });

/** Las mismas que guarda el servidor (`handlers/surveys`), para verlas al crear la encuesta. */
export const OPCIONES_VERDADERO_FALSO = ['Verdadero', 'Falso'];

const opcionesEscritas = (p: PreguntaBorrador) => p.opciones.map((o) => o.texto.trim()).filter(Boolean);

/** La primera pregunta que no se puede enviar, y por qué. */
export const problemaDePreguntas = (preguntas: PreguntaBorrador[]): { id: string; mensaje: string } | null => {
    for (const [i, p] of preguntas.entries()) {
        const problema = (mensaje: string) => ({ id: p.id, mensaje: `Pregunta ${i + 1}: ${mensaje}` });
        if (!p.titulo.trim()) return problema('escribe qué quieres preguntar.');
        if (p.tipo !== 'multiple') continue;
        const opciones = opcionesEscritas(p);
        if (opciones.length < 2) return problema('escribe al menos dos opciones.');
        const repetida = opciones.find((o, j) => opciones.indexOf(o) !== j);
        if (repetida) return problema(`la opción «${repetida}» está repetida.`);
    }
    return null;
};

/** Las preguntas como las recibe el backend: las opciones en blanco no viajan. */
export const armarPreguntas = (preguntas: PreguntaBorrador[]): CreateSurveyQuestion[] =>
    preguntas.map((p) => ({
        titulo: p.titulo.trim(),
        descripcion: p.descripcion.trim(),
        tipo: p.tipo,
        opciones: p.tipo === 'multiple' ? opcionesEscritas(p) : undefined,
        escalaMax: p.tipo === 'escala' ? p.escalaMax : undefined,
        required: p.required,
    }));
