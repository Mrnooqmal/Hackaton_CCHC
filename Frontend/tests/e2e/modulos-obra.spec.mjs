// Módulos de las fases en el detalle de obra, con los formularios y las firmas que
// se abren desde ellos.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const persona = (n, nombre, apellido) => ({
    personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido, cargo: 'CARPINTERO', estado: 'activo', habilitado: true,
    rol: 'trabajador', obraIds: ['o-1'], asignaciones: [{ obraId: 'o-1', cargos: ['CARPINTERO'] }],
});
const OBRA = { obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa', faseDeming: 'plan' };
const figura = (aplica, obligatorio = false, motivo = '') => ({ aplica, obligatorio, motivo });
const RESUMEN = {
    ambito: 'obra', obraId: 'o-1', dotacion: { dotacion: 31, origen: 'declarada', calculada: 28, declarada: 31, observacion: 'incluye subcontrato' },
    obligaciones: {
        dotacion: 31, ambito: 'obra', ComiteParitario: figura(true, true, 'Más de 25 personas trabajadoras en este ámbito (Art. 23).'),
        DelegadoSST: figura(true, false, 'Con 31 personas no es obligatorio, pero puede designarse de forma voluntaria (Art. 66).'),
        DepartamentoPrevencion: figura(false), EncargadoGestionRiesgo: figura(false),
    },
    organos: [], destinatarios: [], registrosIndicadores: null,
};
const EMPRESA = {
    ...RESUMEN, ambito: 'empresa', obraId: null, dotacion: { ...RESUMEN.dotacion, origen: 'calculada' },
    organos: [{ organoId: 'g-1', tipo: 'ComiteParitario', estado: 'Vigente', origen: 'Obligatorio', fechaTerminoMandato: '2028-03-03T12:00:00Z' }],
    registrosIndicadores: { perfil: 'minimo', itemFuf: 47, articulo: 'Art. 75' },
};
const item = (key, titulo, alcancePlantilla, extra = {}) => ({ key, tipo: key, titulo, articulo: 'Art. 15', naturaleza: 'derivado_miper', alcancePlantilla, accion: 'DIFUSION_FIRMA', ...extra });
const CARGOS = [
    { codigo: 'CARPINTERO', label: 'Carpintero', kit: [item('ALTURA', 'Trabajos en altura', 'tenant', { bloqueante: true }), item('IRL', 'Riesgos del cargo', 'obra')] },
    { codigo: 'JORNAL', label: 'Jornal', kit: [item('ASEO', 'Orden y aseo', 'tenant')] },
];
const CONSOLIDADO = {
    generadoEn: `${hoy}T15:00:00Z`, periodo: { desde: `${hoy.slice(0, 4)}-01-01` }, indicadores: { numeroAccidentes: 3, tasaFrecuencia: 183.28, diasPerdidos: 12 },
    investigacionesATEP: { pendientes: 1, cerradas: 1 }, medidasCorrectivas: { total: 4, implementadas: 2, verificadas: 1, vencidas: 1 },
    vigilancia: { enVigilancia: 2, totalActivos: 31 }, causasRecurrentes: [{ descripcion: 'falta de baranda', incidentes: 2 }],
};
const medida = (numero, estado, extra = {}) => ({ incidentId: 'i-1', numero, medida: `Medida ${numero}`, causaRaiz: 'Falta de baranda', responsableNombre: 'Beto Díaz', fechaMaxEjecucion: '2026-11-03', estado, vencida: false, ...extra });
const INCIDENTES = [
    { incidentId: 'i-1', obraId: 'o-1', tipo: 'accidente', gravedad: 'grave', estado: 'abierto', descripcion: 'Caída', fecha: '2026-12-01', medidasCorrectivas: [{}] },
    { incidentId: 'i-2', obraId: 'o-1', tipo: 'accidente', gravedad: 'leve', estado: 'cerrado', descripcion: 'Corte', fecha: '2026-12-02' },
];

async function preparar(page, { documentos = [], actividades = [], resumen = RESUMEN, tamano = 31, fallan = {}, medidas = [], obra = {} } = {}) {
    const pedidos = [];
    await page.addInitScript(() => {
        for (const [k, v] of Object.entries({ auth_token: 'token-de-prueba', session_id: 'sesion', obraScope: 'obra', selectedObraId: 'o-1', tenant_id: 't-1' })) localStorage.setItem(k, v);
    });
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname, searchParams } = new URL(pedido.url());
        const cabeceras = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (pedido.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers: cabeceras });
        const json = (data, status = 200) => ruta.fulfill({ status, headers: cabeceras, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }) });
        const clave = `${pedido.method()} ${pathname}`;
        if (pedido.method() !== 'GET') pedidos.push([clave, pathname === '/s3' ? null : pedido.postDataJSON()]);
        if (fallan[clave] > 0) { fallan[clave] -= 1; return json('Error interno', 500); }
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: 'p-99', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: ['obras.detalle', 'obra.subir_documentos', 'empresa.ver', 'incidentes.ver', 'incidentes.historial', 'incidentes.reportar', 'incidentes.calificar_accidente'], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: 1, obras: [OBRA] });
        if (clave === 'PUT /obras/o-1') return json({ obra: Object.assign(obra, pedido.postDataJSON()) });
        if (pathname === '/obras/o-1') return json({ ...OBRA, ...obra });
        if (pathname === '/obras/o-1/check/consolidado') return json(CONSOLIDADO);
        if (pathname === '/obras/o-1/medidas-correctivas') return json({ medidas, resumen: { total: medidas.length, verificadas: medidas.filter((m) => m.estado === 'verificada').length, vencidas: 0 } });
        if (/^\/incidents\/i-1\/medidas\//.test(pathname)) {
            medidas.find((m) => pathname.endsWith(`/${m.numero}`)).estado = pedido.postDataJSON().estado;
            return json({});
        }
        if (/investigaciones\/i-1\/cerrar$|registros\/at-ep$/.test(pathname)) {
            return pedido.postDataJSON().firmante.pin === '1234' ? json({ documentId: 'd-9', token: 't', hash: 'h' }) : json('PIN incorrecto', 400);
        }
        if (pathname === '/tenants/t-1') return json({ tenantId: 't-1', nombre: 'Constructora', cantidadTrabajadores: tamano });
        if (pathname === '/tenants/t-1/cargos') return json({ cargos: CARGOS });
        if (pathname === '/personas') return json({ total: 2, personas: [persona(1, 'Antonio', 'Soto'), persona(2, 'Beto', 'Díaz')] });
        if (pathname === '/estructura/resumen') return json(resumen);
        if (pathname === '/estructura/completitud') {
            return json({
                ambito: searchParams.get('ambito'), obraId: 'o-1', dotacion: RESUMEN.dotacion, limiteRegistroDT: null, requisitos: [], bloques: [], itemsNoCubiertos: [],
                resumen: { total: 0, exigibles: 0, cumplidos: 0, parciales: 0, pendientes: 0, vencidos: 0, noAplica: 0, fueraDeAlcance: 0, progreso: 0 },
            });
        }
        if (pathname === '/incidents') return json(INCIDENTES);
        if (pathname === '/uploads/presigned-url') return json({ uploadUrl: `${API}/s3`, fileKey: 'k-1' });
        if (pathname === '/uploads/confirm') return json({ confirmed: true, documento: { url: 'k-1', nombre: 'a.pdf' } });
        if (clave === 'POST /documents') {
            const nuevo = { documentId: `d-${documentos.length + 1}`, createdAt: new Date().toISOString(), ...pedido.postDataJSON() };
            documentos.push(nuevo);
            return json(nuevo);
        }
        if (pathname === '/documents') return json({ documents: searchParams.get('clasificacion') === 'obra' ? documentos : [], types: {} });
        if (clave === 'POST /activities') {
            const nueva = { activityId: `a-${actividades.length + 1}`, estado: 'programada', ...pedido.postDataJSON() };
            actividades.push(nueva);
            return json(nueva);
        }
        if (pathname === '/activities') return json({ activities: actividades });
        return json([]);
    });
    return pedidos;
}

const panel = (page, nombre) => page.getByRole('dialog', { name: nombre });
const abrir = async (page, modulo, fase = 'Hacer') => {
    await page.goto('/obras/o-1');
    await page.getByRole('tab', { name: new RegExp(fase) }).or(page.getByRole('button', { name: new RegExp(`^${fase}`) })).first().click();
    await page.getByRole('button', { name: new RegExp(`^${modulo}`) }).click();
};
const enviados = (pedidos, clave) => pedidos.filter(([c]) => c === clave).map(([, cuerpo]) => cuerpo);

test('Estructura preventiva: lo obligatorio primero, y se constituye también lo voluntario', async ({ page }) => {
    await preparar(page);
    await abrir(page, 'Estructura preventiva');
    const p = panel(page, 'Estructura preventiva');
    await expect(p).toContainText('corresponde constituir Comité Paritario');
    await expect(p).toContainText('el sistema cuenta 28 personas asignadas');
    await expect(p).toContainText('Obligatorio · pendiente');
    await expect(p.getByRole('button', { name: /^Constituir/ })).toHaveCount(2);
    await p.getByRole('button', { name: 'Constituir Delegado SST' }).click();
    await expect(page).toHaveURL(/estructura\/constituir\?ambito=obra&obraId=o-1&tipo=DelegadoSST/);
});

test('Mi Empresa: el órgano vigente se abre; si falla subir los indicadores, el panel sigue ahí', async ({ page }) => {
    await preparar(page, { resumen: EMPRESA, fallan: { 'POST /documents': 1 } });
    await page.goto('/mi-empresa?tab=ds44');
    const seccion = page.locator('#estructura-preventiva');
    await expect(seccion).toContainText('Vigente · Mandato hasta el 3 mar 2028');
    await expect(seccion.getByRole('button', { name: 'Constituir Comité Paritario' })).toHaveCount(0);
    await seccion.locator('input[type=file]').setInputFiles({ name: 'i.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
    await expect(seccion.getByRole('alert')).toBeVisible();
    await expect(seccion).toContainText('Debe contener');
    await seccion.getByRole('button', { name: 'Ver Comité Paritario' }).click();
    await expect(page).toHaveURL(/estructura\/organos\/g-1/);
});

test('Registros de gestión: cómo va cada uno; un simulacro programado no cuenta como hecho', async ({ page }) => {
    const pedidos = await preparar(page);
    await abrir(page, 'Registros de gestión');
    const p = panel(page, 'Registros de gestión');
    await expect(p).toContainText('2 incidentes · Art. 73');
    await expect(p).toContainText('1 pendiente · Art. 71');
    await expect(p).toContainText('Sin ensayo en los últimos 12 meses');
    await expect(p).toContainText('en Estructura preventiva');

    await p.getByRole('button', { name: 'Programar simulacro' }).click();
    const f = panel(page, 'Programar simulacro');
    await expect(f).not.toContainText('undefined');
    await f.getByRole('button', { name: 'Programar' }).click();
    await expect(f.getByRole('alert')).toHaveText('Elige quién la dirige.');
    // Escape cierra solo lo de más arriba: el desplegable, luego el formulario.
    await f.getByRole('button', { name: 'Relator' }).or(f.getByRole('combobox', { name: 'Relator' })).first().click();
    await page.keyboard.press('Escape');
    await expect(f).toBeVisible();
    await f.getByRole('button', { name: 'Relator' }).or(f.getByRole('combobox', { name: 'Relator' })).first().click();
    await page.getByRole('option', { name: /Beto Díaz/ }).click();
    await f.getByRole('button', { name: 'Programar' }).click();
    await expect(f).toHaveCount(0);
    await expect(p).toContainText('Programado para el');
    expect(enviados(pedidos, 'POST /activities')).toEqual([{ tipo: 'SIMULACRO', titulo: 'Ensayo anual del plan de emergencias', fecha: hoy, relatorId: 'p-2', obraId: 'o-1', tenantId: 't-1' }]);
});

test('Eventos sobrevinientes: se registra con la fecha del hecho y queda en la lista', async ({ page }) => {
    const pedidos = await preparar(page, { fallan: { 'POST /documents': 1 } });
    await abrir(page, 'Eventos sobrevinientes');
    const p = panel(page, 'Eventos sobrevinientes');
    await expect(p.getByText('Sin registros')).toHaveCount(2);
    const registrar = p.getByRole('button', { name: 'Registrar: Riesgo grave e inminente' });
    await registrar.click();
    const f = panel(page, 'Registrar evento');
    await expect(f).toBeVisible();
    // Escape cierra el formulario, no el módulo, y el foco vuelve a su botón.
    await page.keyboard.press('Escape');
    await expect(f).toHaveCount(0);
    await expect(p).toBeVisible();
    await expect(registrar).toBeFocused();

    await registrar.click();
    await f.getByLabel('Fecha del hecho').fill('2026-02-10');
    await f.getByLabel('Qué ocurrió').fill('Excavación sin entibar');
    await f.locator('input[type=file]').setInputFiles({ name: 'acta.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
    await f.getByRole('button', { name: 'Registrar' }).click();
    await expect(f.getByRole('alert')).toBeVisible();
    await f.getByRole('button', { name: 'Registrar' }).click();
    await expect(f).toHaveCount(0);
    await expect(p).toContainText('1 registro · Art. 18');
    await expect(p).toContainText('10 feb 2026');
    await expect(p).toContainText('Excavación sin entibar');
    await expect(p.getByRole('button', { name: 'Ver Riesgo grave e inminente' })).toBeVisible();
    expect(enviados(pedidos, 'POST /documents').at(-1)).toMatchObject({ tipo: 'REGISTRO_RIESGO_GRAVE', fecha: '2026-02-10', clasificacion: 'obra', s3Key: 'k-1', archivoNombre: 'acta.pdf' });
});

test('Registro de actividad: el PIN equivocado se explica; al firmar queda el enlace para abrirlo', async ({ page }) => {
    const pedidos = await preparar(page, { documentos: [{ documentId: 'd-1', tipo: 'REGISTRO_AT_EP', titulo: 'Registro', createdAt: `${new Date().getFullYear()}-01-01T15:00:00Z` }] });
    await abrir(page, 'Registro de actividad preventiva');
    const p = panel(page, 'Registro de actividad preventiva');
    await expect(p).toContainText(`Firmado por última vez el 1 ene ${new Date().getFullYear()}`);
    await expect(p).toContainText('2 incidentes, 1 abierto');
    await p.getByRole('button', { name: 'Firmar y exportar' }).click();
    const f = panel(page, 'Firmar y exportar');
    const firmar = f.getByRole('button', { name: 'Firmar y exportar' });
    await expect(firmar).toBeDisabled();
    await f.getByLabel('Tu PIN de firma').fill('9999');
    await firmar.click();
    await expect(f).toContainText('PIN incorrecto');
    await expect(f.getByLabel('Tu PIN de firma')).toHaveValue('');
    await f.getByLabel('Tu PIN de firma').fill('1234');
    const [pestana] = await Promise.all([page.waitForEvent('popup'), firmar.click()]);
    await pestana.close();
    await expect(f).toHaveCount(0);
    await expect(p.getByRole('button', { name: 'Abrir el registro firmado' })).toBeVisible();
    const anio = new Date().getFullYear();
    expect(enviados(pedidos, 'POST /obras/o-1/registros/at-ep').at(-1)).toEqual({ periodo: { desde: `${anio}-01-01`, hasta: `${anio}-12-31` }, firmante: { personaId: 'p-99', pin: '1234' }, metodo: 'PIN' });
});

test('Onboarding: se sube la plantilla que falta y se desmarca lo que no aplica; si falla, no cambia', async ({ page }) => {
    const pedidos = await preparar(page, { fallan: { 'PUT /obras/o-1': 1 } });
    await abrir(page, 'Onboarding de la obra');
    const p = panel(page, 'Onboarding de la obra');
    await expect(p.getByRole('button', { name: /^Carpintero/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(p).toContainText('Recibe 2 de 2 documentos. Falta subir 1 plantilla');

    const altura = p.getByRole('checkbox', { name: 'Trabajos en altura' });
    await altura.click();
    await expect(p.getByRole('alert')).toBeVisible();
    await expect(altura).toBeChecked();
    await altura.click();
    await expect(altura).not.toBeChecked();
    await expect(p).toContainText('Recibe 1 de 2 documentos');
    await expect(p.getByRole('alert')).toHaveCount(0);

    await p.getByLabel('Subir plantilla de Riesgos del cargo').setInputFiles({ name: 'irl.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
    await expect(p.getByRole('button', { name: 'Ver plantilla de Riesgos del cargo' })).toBeVisible();
    await expect(p).not.toContainText('Falta');
    page.once('dialog', (d) => d.accept());
    await p.getByRole('button', { name: 'Quitar plantilla de Riesgos del cargo' }).click();
    await expect(p).toContainText('Falta la plantilla de esta obra');

    await p.getByRole('button', { name: 'Jornal' }).click();
    await expect(p.getByRole('checkbox')).toHaveCount(1);
    const [, aplicabilidad, plantilla, quitada] = enviados(pedidos, 'PUT /obras/o-1');
    expect(aplicabilidad).toEqual({ aplicabilidadKit: { CARPINTERO: { ALTURA: 'no_aplica' } } });
    expect(plantilla.plantillasOnboarding.CARPINTERO.IRL).toMatchObject({ fileKey: 'k-1' });
    expect(quitada).toEqual({ plantillasOnboarding: { CARPINTERO: {} } });
});

test('Consolidado: se carga al entrar; si falla se dice y se reintenta', async ({ page }) => {
    await preparar(page, { fallan: { 'GET /obras/o-1/check/consolidado': 1 } });
    await abrir(page, 'Consolidado del período', 'Verificar');
    const p = panel(page, 'Consolidado del período');
    await expect(p.getByRole('alert')).toContainText('No se pudo cargar');
    await p.getByRole('button', { name: 'Reintentar' }).click();
    await expect(p).toContainText('Tasa de frecuencia 183,28 · 12 días perdidos');
    await expect(p).toContainText('1 vencida · 2 implementadas, 1 verificada');
    await expect(p.getByRole('region', { name: 'Causas que se repiten' })).toContainText('2 incidentes');
});

test('Investigaciones: al firmar el informe el caso sale de la lista sin recargar la obra', async ({ page }) => {
    const pedidos = await preparar(page);
    await abrir(page, 'Investigaciones AT/EP', 'Verificar');
    const p = panel(page, 'Investigaciones AT/EP');
    await expect(p).toContainText('Grave · 1 dic 2026');
    await p.getByRole('button', { name: 'Cerrar y firmar informe: Caída' }).click();
    const f = panel(page, 'Cerrar investigación');
    await f.getByLabel('Tu PIN de firma').fill('1234');
    await page.keyboard.press('Enter');
    await expect(f).toHaveCount(0);
    await expect(p).toContainText('No hay investigaciones pendientes');
    await expect(page.getByText('Investigación cerrada.', { exact: false })).toBeVisible();
    expect(enviados(pedidos, 'POST /obras/o-1/investigaciones/i-1/cerrar')).toHaveLength(1);
});

test('Medidas correctivas: avanzan de a un paso, y un rechazo se ve en su renglón', async ({ page }) => {
    const pedidos = await preparar(page, { medidas: [medida(1, 'pendiente', { vencida: true }), medida(2, 'verificada')], fallan: { 'PUT /incidents/i-1/medidas/1': 1 } });
    await abrir(page, 'Medidas correctivas', 'Actuar');
    const p = panel(page, 'Medidas correctivas');
    await expect(p).toContainText('Pendiente · Venció el 3 nov 2026 · Beto Díaz');
    await p.getByRole('button', { name: 'Marcar en proceso: Medida 1' }).click();
    await expect(p.getByRole('alert')).toBeVisible();
    await p.getByRole('button', { name: 'Marcar en proceso: Medida 1' }).click();
    await expect(p.getByRole('button', { name: 'Marcar implementada: Medida 1' })).toBeVisible();
    await expect(p.getByRole('button', { name: /Medida 2$/ })).toHaveCount(1);
    expect(enviados(pedidos, 'PUT /incidents/i-1/medidas/1').at(-1)).toEqual({ estado: 'en_proceso' });
    await p.getByRole('button', { name: 'Ver caso de: Medida 1' }).click();
    await expect(page).toHaveURL(/\/incidents\/i-1$/);
});

test('Medidas correctivas: que no carguen no es lo mismo que no tener', async ({ page }) => {
    await preparar(page, { fallan: { 'GET /obras/o-1/medidas-correctivas': 1 } });
    await abrir(page, 'Medidas correctivas', 'Actuar');
    const p = panel(page, 'Medidas correctivas');
    await expect(p.getByRole('alert')).toContainText('No se pudieron cargar');
    await p.getByRole('button', { name: 'Reintentar' }).click();
    await expect(p).toContainText('No hay medidas registradas aquí');
});

test('Actualizaciones: lo que falta lleva a Planificar y lo vigente se abre', async ({ page }) => {
    const reciente = new Date().toISOString();
    await preparar(page, { documentos: [
        { documentId: 'd-1', tipo: 'MIPER', titulo: 'MIPER', s3Key: 'k', createdAt: reciente },
        { documentId: 'd-2', tipo: 'REGLAMENTO_INTERNO', titulo: 'RI', s3Key: 'k', createdAt: '2020-01-01T12:00:00Z' },
    ] });
    await abrir(page, 'Actualizaciones hacia Planificar', 'Actuar');
    const p = panel(page, 'Actualizaciones hacia Planificar');
    await expect(p).toContainText('Actualizado hoy · Art. 7');
    await expect(p).toContainText('Toca revisarlo: actualizado hace');
    await expect(p.getByRole('button', { name: 'Ver Matriz de riesgos (MIPER)' })).toBeVisible();
    await p.getByRole('button', { name: 'Ir a Planificar por Reglamento interno' }).click();
    await expect(p).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Módulos de Planificar' })).toBeVisible();
});

test('Constituir: el aviso dice lo mismo que el panel, según la dotación declarada', async ({ page }) => {
    // Hay 2 personas asignadas y 31 declaradas: mandan las declaradas.
    await preparar(page);
    await abrir(page, 'Estructura preventiva');
    await panel(page, 'Estructura preventiva').getByRole('button', { name: 'Constituir Comité Paritario' }).click();
    await expect(page.getByText('Quedará registrado como')).toHaveText(/Más de 25 personas.*Quedará registrado como obligatorio\./);
});

test('Constituir: si no se puede consultar la obligación, no la inventa', async ({ page }) => {
    await preparar(page, { fallan: { 'GET /estructura/resumen': 5 } });
    await page.goto('/estructura/constituir?ambito=obra&obraId=o-1&tipo=ComiteParitario');
    await expect(page.getByText('No se pudo comprobar si es obligatorio')).toBeVisible();
    await expect(page.getByText('Quedará registrado como')).toHaveCount(0);
});
