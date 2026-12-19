import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const admin = {
    personaId: 'p-1', tenantId: 't-1', rut: '12.345.678-5', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin',
    permisos: ['personas.crear', 'personas.ver'], habilitado: true, passwordTemporal: false, pinConfigurado: true,
};
const CATALOGOS = {
    roles: ['Supervisor', 'Persona trabajadora'], rolesSupervisor: ['Supervisor'], cargos: [], obras: [], supervisores: [],
};
const YA_EXISTE = 'Ya existe en la empresa: se omite';
const REPETIDO = 'RUT repetido en la planilla (fila 2): se omite';
const fila = (filaExcel, rut, nombre, extra = {}) => ({
    filaExcel, rut, nombre, apellidoPaterno: 'Prueba', apellidoMaterno: '', fechaNacimiento: '', email: '', rol: 'Persona trabajadora', cargo: '', obra: '',
    supervisor: '', nivelEscolar: '', contactoEmergenciaNombre: '', contactoEmergenciaTelefono: '', contactoEmergenciaRelacion: '', cursos: '',
    errores: [], advertencias: [], estado: 'ok', omision: null, yaExisteEnEmpresa: false, obraIds: [], supervisorRutKey: null, ...extra,
});
const PLANILLA = [
    fila(2, '16161616-8', 'Beatriz'),
    fila(3, '12345678-9', 'Carlos', { estado: 'error', errores: ['RUT inválido'] }),
    fila(4, '15151515-0', 'Elena', { estado: 'omitida', omision: YA_EXISTE, yaExisteEnEmpresa: true }),
    fila(5, '17171717-5', 'Diego'),
    fila(6, '16161616-8', 'Beatriz bis', { estado: 'omitida', omision: REPETIDO }),
];
const CARGA = {
    cargaId: 'c-1', estado: 'completada', creadaEn: new Date().toISOString(), terminadaEn: new Date().toISOString(),
    total: 4, procesadas: 4, creadas: 2, fallidas: 0, omitidas: 2,
    filasOmitidas: [{ fila: 4, rut: '15151515-0', motivo: YA_EXISTE }, { fila: 6, rut: '16161616-8', motivo: REPETIDO }],
    filasFallidas: [], filasEnReintento: [], correosFallidos: [], avisos: [], supervisoresAsignados: 0, sinSupervisor: [],
};

test('una fila que ya existe o está repetida se omite con aviso, sin pedir corrección, y el resultado la muestra como que ya existía', async ({ page }) => {
    const enviadas = [];
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
    }, admin);
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data, status = 200) => ruta.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') return json({ success: true, data: { user: admin, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } } });
        if (url.pathname === '/personas/carga-masiva/validar') return json({ success: true, data: { filas: PLANILLA, catalogos: CATALOGOS, resumen: {} } });
        if (url.pathname === '/personas/carga-masiva/confirmar') {
            enviadas.push(...JSON.parse(ruta.request().postData()).filas);
            return json({ success: true, data: { cargaId: 'c-1', encoladoIncompleto: false } }, 202);
        }
        if (url.pathname === '/personas/cargas/c-1') return json({ success: true, data: CARGA });
        if (url.pathname === '/personas/cargas') return json({ success: true, data: { cargas: [] } });
        return json({ success: true, data: [] });
    });
    await page.goto('/personas/carga-masiva');
    await page.locator('input[type=file]').setInputFiles({ name: 'personas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('xlsx') });
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('tbody tr')).toHaveCount(5);

    const filaN = (n) => page.locator('tbody tr').filter({ has: page.getByLabel(`Seleccionar fila ${n}`) });
    const obs = (n) => filaN(n).locator('td.cm-obs');

    await expect(obs(3)).toHaveText('No se carga hasta corregir: RUT inválido');
    await expect(obs(3)).toHaveClass(/cm-obs--err/);
    await expect(filaN(3)).toHaveClass(/cm-row-error/);

    for (const [n, texto] of [[4, YA_EXISTE], [6, REPETIDO]]) {
        await expect(obs(n)).toHaveText(texto);
        await expect(obs(n)).toHaveClass(/cm-obs--omitida/);
        await expect(obs(n)).not.toHaveClass(/cm-obs--err/);
        await expect(filaN(n)).not.toHaveClass(/cm-row-error/);
        const barra = await filaN(n).locator('td').first().evaluate((td) => getComputedStyle(td).boxShadow);
        expect(barra).toBe('none');
    }

    await expect(page.locator('.cm-repisa-hint')).toHaveText('Quedan fuera 3 filas: 1 por corregir, 1 que ya existe en la empresa y 1 repetida en la planilla.');
    await expect(page.locator('.cm-repisa .btn-primary')).toHaveText('Crear 2 personas');

    await page.locator('.cm-repisa .btn-primary').click();
    await expect(page.locator('.cm-omitidas')).toBeVisible();
    expect(enviadas.map((f) => f.filaExcel)).toEqual([2, 4, 5, 6]);

    await expect(page.locator('.cm-stat-omitida')).toContainText('2Ya existían');
    await expect(page.locator('.cm-omitidas strong')).toHaveText('2 filas ya existían y se omitieron');
    await expect(page.locator('.cm-omitidas tbody tr')).toHaveText([/4\s*15151515-0\s*Ya existe en la empresa: se omite/, /6\s*16161616-8\s*RUT repetido en la planilla \(fila 2\): se omite/]);
    await expect(page.locator('.cm-stat-err')).toHaveCount(0);
});
