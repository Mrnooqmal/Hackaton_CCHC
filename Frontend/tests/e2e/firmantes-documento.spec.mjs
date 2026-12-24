// Quiénes firman un documento del DS 44: el panel es el mismo en Cumplimiento (la
// obra) y en el Repositorio, y elige a las personas con el selector de Encuestas.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const persona = (n, nombre, apellido, cargo, extra = {}) => ({
    personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido, cargo, estado: 'activo', habilitado: true,
    rol: 'trabajador', rolNombre: 'Persona trabajadora', rolTipo: 'trabajador',
    obraIds: ['o-1'], asignaciones: [{ obraId: 'o-1', cargos: [cargo], supervisorPersonaId: null }], ...extra,
});
const PERSONAS = [
    persona(1, 'Antonio', 'Soto', 'CAPATAZ'), persona(2, 'Beto', 'Díaz', 'CARPINTERO'), persona(3, 'Carla', 'Muñoz', 'CARPINTERO', { habilitado: false }),
    persona(4, 'Diego', 'Rojas', 'SOLDADOR'), persona(5, 'Elena', 'Vera', 'CARPINTERO', { estado: 'inactivo' }),
    persona(6, 'Mario', 'Gil', 'CARPINTERO', { obraIds: ['o-2'], asignaciones: [{ obraId: 'o-2', cargos: ['CARPINTERO'] }] }),
];
const OBRAS = [['o-1', 'Edificio Norte'], ['o-2', 'Edificio Sur']].map(([obraId, nombre]) => ({ obraId, tenantId: 't-1', nombre, estado: 'activa', faseDeming: 'plan' }));

const requisito = (id, item, titulo, extra) => ({
    id, item, titulo, bloque: null, ambito: 'obra', estado: 'Pendiente', detalle: null, justificacion: null, tipos: [], ...extra,
});
const CARGAR = 'Procedimiento de trabajo seguro';
const ASISTENTES = 'Capacitación en EPP';
// Un mismo par de requisitos en cada ítem: así aparecen en cualquier fase y sección.
const REQUISITOS = Array.from({ length: 50 }, (_, i) => i + 1).flatMap((item) => [
    requisito(`c-${item}`, item, CARGAR, { cargar: { tipo: 'PROCEDIMIENTO_TRABAJO', que: 'el procedimiento' } }),
    requisito(`a-${item}`, item, ASISTENTES, { estado: 'Parcial', accion: { tipo: 'asignar_firmantes', documentId: 'd-9', falta: 'indicar quiénes asistieron' } }),
]);

async function preparar(page, { obraElegida = 'o-1', requisitos = REQUISITOS, documentos = [], fallan = {} } = {}) {
    const asignados = [];
    // Lo que se escribió, por ruta. `fallan` da cuántas veces falla cada una antes de responder bien.
    Object.defineProperty(asignados, 'pedidos', { value: [] });
    await page.addInitScript((obra) => {
        for (const [k, v] of Object.entries({ auth_token: 'token-de-prueba', session_id: 'sesion', obraScope: 'obra', selectedObraId: obra, tenant_id: 't-1' })) localStorage.setItem(k, v);
    }, obraElegida);
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname, searchParams } = new URL(pedido.url());
        const cabeceras = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (pedido.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers: cabeceras });
        const json = (data) => ruta.fulfill({ status: 200, headers: cabeceras, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        if (pedido.method() !== 'GET') {
            const clave = `${pedido.method()} ${pathname}`;
            asignados.pedidos.push([clave, pathname === '/s3' ? null : pedido.postDataJSON()]);
            if (fallan[clave] > 0) {
                fallan[clave] -= 1;
                return ruta.fulfill({ status: 500, headers: cabeceras, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Error interno' }) });
            }
        }
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: 'p-99', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: ['repositorio.ver', 'repositorio.ver_general', 'obras.detalle', 'obra.subir_documentos'], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: OBRAS.length, obras: OBRAS });
        if (pathname === '/obras/o-1') return json(OBRAS[0]);
        if (pathname === '/tenants/t-1/cargos') return json({ cargos: [['CARPINTERO', 'Carpintero'], ['SOLDADOR', 'Soldador'], ['CAPATAZ', 'Capataz']].map(([codigo, label]) => ({ codigo, label, kit: [] })) });
        if (pathname === '/personas') {
            const personas = PERSONAS.filter((p) => !searchParams.get('obraId') || p.obraIds.includes(searchParams.get('obraId')));
            return json({ total: personas.length, personas });
        }
        if (pathname === '/estructura/completitud') {
            return json({
                ambito: searchParams.get('ambito'), obraId: searchParams.get('obraId'), dotacion: { dotacion: 4, origen: 'calculada', calculada: 4, declarada: null },
                limiteRegistroDT: null, requisitos, bloques: [], itemsNoCubiertos: [],
                resumen: { total: 100, exigibles: 100, cumplidos: 0, parciales: 50, pendientes: 50, vencidos: 0, noAplica: 0, fueraDeAlcance: 0, progreso: 25 },
            });
        }
        if (pathname === '/uploads/presigned-url') return json({ uploadUrl: `${API}/s3`, fileKey: 'k-1' });
        if (pathname === '/uploads/confirm') return json({ confirmed: true, documento: { url: 'k-1', nombre: 'a.pdf' } });
        if (pathname === '/documents' && pedido.method() === 'POST') return json({ documentId: 'd-1' });
        if (pathname === '/documents') return json({ documents: documentos, types: {} });
        const uno = documentos.find((d) => pathname === `/documents/${d.documentId}`);
        if (uno) return json(uno);
        const asignar = pathname.match(/^\/documents\/([^/]+)\/assign$/);
        if (asignar) {
            asignados.push([asignar[1], pedido.postDataJSON().personaIds.sort()]);
            return json({ asignaciones: [], recordados: 0 });
        }
        return json([]);
    });
    return asignados;
}

const panel = (page) => page.getByRole('dialog');
const archivo = { name: 'procedimiento.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
const abrirRepositorio = async (page) => {
    await page.goto('/documents-repository');
    await page.getByRole('button', { name: /DS ?44/ }).first().click();
};

test('Cumplimiento: al cargar, los firmantes se eligen por cargo y son opcionales', async ({ page }) => {
    // La obra de la pantalla manda, aunque en la cabecera haya otra elegida.
    const asignados = await preparar(page, { obraElegida: 'o-2' });
    await page.goto('/obras/o-1');
    await page.getByRole('button', { name: /Sistema de gestión/ }).click();
    const abrir = () => page.getByTitle('Cargar el procedimiento').first().click();
    const cargar = panel(page).getByRole('button', { name: 'Cargar documento' });
    await abrir();
    await expect(panel(page)).toContainText('Opcional');
    await cargar.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Selecciona el archivo.');
    await panel(page).locator('input[type=file]').setInputFiles(archivo);
    await expect(panel(page).getByRole('alert')).toHaveCount(0);

    // Las fechas: sin caducidad no se pide hasta cuándo vale.
    await expect(panel(page).getByLabel('Fecha de caducidad')).toBeVisible();
    await panel(page).getByRole('switch', { name: 'El documento caduca' }).uncheck();
    await expect(panel(page).getByLabel('Fecha de caducidad')).toHaveCount(0);


    await panel(page).getByRole('radio', { name: 'Por cargo' }).check();
    await cargar.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Elige al menos un cargo.');
    await expect(panel(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
    await panel(page).getByRole('checkbox', { name: /^Carpintero/ }).check();
    await expect(panel(page)).not.toContainText('Elige al menos un cargo.');
    // Ni la persona inactiva ni la de la otra obra.
    await expect(panel(page).getByRole('group', { name: 'Personas de Carpintero' }).getByRole('listitem')).toHaveText([/Beto Díaz/, /Carla Muñoz.*Sin enrolar/]);
    await panel(page).getByRole('checkbox', { name: /^Soldador/ }).check();
    await expect(panel(page)).toContainText('Lo firman 3 personas');
    await cargar.click();
    await expect(panel(page)).toHaveCount(0);
    expect([...asignados]).toEqual([['d-1', ['p-2', 'p-3', 'p-4']]]);

    // Arrepentirse de los firmantes: se carga sin pedir ninguna firma.
    await abrir();
    await panel(page).locator('input[type=file]').setInputFiles(archivo);
    await panel(page).getByRole('radio', { name: 'Toda la obra' }).check();
    await expect(panel(page)).toContainText('Firman las 4 personas de Edificio Norte.');
    await panel(page).getByRole('button', { name: 'Quitar a los firmantes' }).click();
    await expect(panel(page).getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(panel(page)).not.toContainText('Lo firman');
    await cargar.click();
    await expect(panel(page)).toHaveCount(0);
    expect(asignados).toHaveLength(1);
});

test('Repositorio: los asistentes de un documento ya cargado son obligatorios', async ({ page }) => {
    const asignados = await preparar(page);
    await abrirRepositorio(page);
    await page.getByRole('button', { name: 'Elegir quiénes firman' }).first().click();
    await expect(panel(page)).toContainText('Asistentes');
    await expect(panel(page).getByRole('button', { name: /^Quitar a los/ })).toHaveCount(0);
    await panel(page).getByRole('button', { name: 'Asignar firmantes' }).click();
    await expect(panel(page)).toContainText('Elige al menos a una persona.');

    await panel(page).getByRole('radio', { name: 'Personas específicas' }).check();
    await panel(page).getByRole('checkbox', { name: 'Todas las personas de Edificio Norte' }).check();
    await panel(page).getByRole('checkbox', { name: /Antonio Soto/ }).uncheck();
    await panel(page).getByRole('button', { name: 'Asignar firmantes' }).click();
    await expect(panel(page)).toHaveCount(0);
    expect([...asignados]).toEqual([['d-9', ['p-2', 'p-3', 'p-4']]]);
});

test('Repositorio, ámbito Empresa: se elige entre las personas de todas las obras', async ({ page }) => {
    await preparar(page);
    await abrirRepositorio(page);
    await page.getByRole('radiogroup', { name: 'Ámbito del formulario' }).or(page.getByLabel('Ámbito del formulario')).first().getByText('Empresa').click();
    await page.getByRole('button', { name: 'Elegir quiénes firman' }).first().click();
    await panel(page).getByRole('radio', { name: 'Toda la empresa' }).check();
    await expect(panel(page)).toContainText('Firman las 5 personas de la empresa, de todas las obras.');
});

test('si falla asignar a los firmantes, reintentar no carga el documento otra vez', async ({ page }) => {
    const asignados = await preparar(page, { fallan: { 'POST /documents/d-1/assign': 1 } });
    await page.goto('/obras/o-1');
    await page.getByRole('button', { name: /Sistema de gestión/ }).click();
    await page.getByTitle('Cargar el procedimiento').first().click();
    await panel(page).locator('input[type=file]').setInputFiles(archivo);
    await panel(page).getByRole('radio', { name: 'Toda la obra' }).check();
    await panel(page).getByRole('button', { name: 'Cargar documento' }).click();
    await expect(panel(page).getByRole('alert')).toBeVisible();
    await expect(panel(page)).toContainText('El documento quedó cargado');
    await expect(panel(page).getByLabel('Fecha del hecho')).toHaveCount(0);

    await panel(page).getByRole('button', { name: 'Asignar firmantes' }).click();
    await expect(panel(page)).toHaveCount(0);
    expect([...asignados]).toEqual([['d-1', ['p-1', 'p-2', 'p-3', 'p-4']]]);
    expect(asignados.pedidos.filter(([clave]) => clave === 'POST /documents')).toHaveLength(1);
});

const asignacion = (n, nombre, estado) => ({ personaId: `p-${n}`, nombre, estado });
const vigente = (asignaciones) => ({
    documentId: 'd-5', tipo: 'PROCEDIMIENTO_TRABAJO', titulo: 'Procedimiento en altura', obraId: 'o-1', clasificacion: 'obra', version: 1,
    estado: 'activo', archivoUrl: 'k-0', s3Key: 'k-0', createdAt: '2025-01-01T12:00:00Z', asignaciones,
});
const vencidos = REQUISITOS.map((r) => (r.titulo === CARGAR ? { ...r, estado: 'Vencido', tipos: ['PROCEDIMIENTO_TRABAJO'] } : r));
const abrirVersion = async (page) => {
    await page.goto('/obras/o-1');
    await page.getByRole('button', { name: /Sistema de gestión/ }).click();
    await page.getByRole('button', { name: 'Nueva versión' }).first().click();
};
const publicadas = (asignados) => asignados.pedidos.filter(([clave]) => clave === 'POST /documents/d-5/nueva-version').map(([, cuerpo]) => cuerpo);

test('Nueva versión: vienen los firmantes de la anterior; si falla la caducidad, no se publica dos veces', async ({ page }) => {
    const documentos = [vigente([asignacion(1, 'Antonio Soto', 'firmado'), asignacion(2, 'Beto Díaz', 'pendiente'), asignacion(5, 'Elena Vera', 'firmado')])];
    const asignados = await preparar(page, { requisitos: vencidos, documentos, fallan: { 'PUT /documents/d-5': 1 } });
    await abrirVersion(page);
    const publicar = panel(page).getByRole('button', { name: 'Publicar v2' });
    await expect(panel(page)).toContainText('La firman 2 personas');
    await expect(panel(page)).toContainText('Elena Vera ya no está en la empresa');
    // Todos los que siguen son de la obra: no se abre a toda la empresa.
    await expect(panel(page).getByRole('switch', { name: 'Incluir personas de otras obras' })).not.toBeChecked();
    await expect(panel(page).getByRole('checkbox', { name: /Antonio Soto.*Firmó la v1/ })).toBeChecked();
    await expect(panel(page).getByRole('checkbox', { name: /Beto Díaz.*No firmó la v1/ })).toBeChecked();

    await publicar.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Selecciona el archivo.');
    await panel(page).locator('input[type=file]').setInputFiles(archivo);
    await publicar.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Escribe el motivo de la revisión.');
    await panel(page).getByLabel('Motivo de la revisión').fill('Revisión anual');

    await expect(panel(page).getByLabel('Fecha de la revisión')).toHaveCount(0);
    await panel(page).getByRole('checkbox', { name: /Comité Paritario/ }).check();
    await expect(panel(page).getByLabel('Fecha de la revisión')).toBeVisible();

    // Se suma a alguien de otra obra y se quita a uno de los anteriores.
    await panel(page).getByRole('switch', { name: 'Incluir personas de otras obras' }).check();
    await panel(page).getByRole('checkbox', { name: /^Mario Gil/ }).check();
    await panel(page).getByRole('checkbox', { name: /Beto Díaz/ }).uncheck();
    await publicar.click();
    await expect(panel(page).getByRole('alert')).toContainText('no se guardó su caducidad');
    await publicar.click();
    await expect(panel(page)).toHaveCount(0);
    expect(publicadas(asignados)).toHaveLength(1);
    expect(publicadas(asignados)[0]).toMatchObject({ motivo: 'Revisión anual', versionEsperada: 1, participantesRevision: { entidades: ['COMITE_PARITARIO'] } });
    expect(publicadas(asignados)[0].firmantes.sort()).toEqual(['p-1', 'p-6']);
});

test('Nueva versión: un firmante anterior de otra obra sigue elegido; al volver a la obra se quita', async ({ page }) => {
    await preparar(page, { requisitos: vencidos, documentos: [vigente([asignacion(1, 'Antonio Soto', 'firmado'), asignacion(6, 'Mario Gil', 'firmado')])] });
    await abrirVersion(page);
    const otras = panel(page).getByRole('switch', { name: 'Incluir personas de otras obras' });
    await expect(otras).toBeChecked();
    await expect(panel(page).getByRole('checkbox', { name: /^Mario Gil/ })).toBeChecked();
    await expect(panel(page)).toContainText('La firman 2 personas');
    await otras.uncheck();
    await expect(panel(page)).toContainText('La firma 1 persona');
});

test('Nueva versión: incluir a personas de otras obras no suma a nadie por su cuenta', async ({ page }) => {
    await preparar(page, { requisitos: vencidos, documentos: [vigente([asignacion(1, 'Antonio Soto', 'firmado')])] });
    await abrirVersion(page);
    const otras = panel(page).getByRole('switch', { name: 'Incluir personas de otras obras' });
    const mario = panel(page).getByRole('checkbox', { name: /^Mario Gil/ });
    await expect(otras).not.toBeChecked();

    await panel(page).getByRole('radio', { name: 'Toda la obra' }).check();
    await expect(panel(page)).toContainText('La firman 4 personas');
    await otras.check();
    await expect(panel(page).getByRole('radio', { name: 'Personas específicas' })).toBeChecked();
    await expect(mario).not.toBeChecked();
    await expect(panel(page)).toContainText('La firman 4 personas');
    await mario.check();
    await expect(panel(page)).toContainText('La firman 5 personas');
    await otras.uncheck();
    await expect(panel(page)).toContainText('La firman 4 personas');

    // Un cargo tampoco crece: Mario también es carpintero, en la otra obra.
    await panel(page).getByRole('radio', { name: 'Por cargo' }).check();
    await panel(page).getByRole('checkbox', { name: /^Carpintero/ }).check();
    await expect(panel(page)).toContainText('La firman 2 personas');
    await otras.check();
    await expect(mario).not.toBeChecked();
    await expect(panel(page)).toContainText('La firman 2 personas');
});

test('DS44: cada archivo va dentro de su requisito, y al cambiar de sección la lista parte desde arriba', async ({ page }) => {
    const requisitos = REQUISITOS.map((r) => (r.titulo === CARGAR ? { ...r, tipos: ['PROCEDIMIENTO_TRABAJO'] } : r));
    await preparar(page, { requisitos, documentos: [vigente([])] });
    await abrirRepositorio(page);
    const secciones = page.getByRole('navigation', { name: 'Secciones del FUF' });
    const archivos = page.getByRole('group', { name: `Documentos de ${CARGAR}` }).first();
    await expect(archivos).toContainText('Procedimiento en altura');
    await archivos.getByRole('button', { name: 'Ver detalles' }).click();
    // El detalle es el panel lateral de siempre. Lo que se abre desde él va encima, y Escape cierra de a uno.
    const detalle = page.getByRole('dialog', { name: 'Detalle del documento' });
    await expect(detalle).toContainText('Procedimiento en altura');
    await detalle.getByRole('button', { name: 'Nueva versión' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(detalle).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(detalle).toHaveCount(0);
    await expect(archivos.getByRole('button', { name: 'Ver detalles' })).toBeFocused();

    // La lista corre con la página y las secciones siguen a la vista.
    await secciones.getByRole('button', { name: /Programa de Trabajo/ }).click();
    await page.locator('.rd-item').last().scrollIntoViewIfNeeded();
    const otra = secciones.getByRole('button', { name: /Identificación de peligros/ });
    await expect(otra).toBeInViewport();
    await otra.click();
    await expect(page.getByRole('heading', { name: /Identificación de peligros/ })).toBeInViewport({ ratio: 1 });
});
