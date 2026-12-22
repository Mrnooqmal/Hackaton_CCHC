import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const admin = {
    personaId: 'p-1', tenantId: 't-1', rut: '12.345.678-5', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin',
    permisos: ['personas.crear', 'personas.ver'], habilitado: true, passwordTemporal: false, pinConfigurado: true,
};
const CATALOGOS = { roles: ['Persona trabajadora'], rolesSupervisor: [], cargos: [], obras: [], supervisores: [] };
const fila = (filaExcel, campos, estado = 'ok', errores = []) => ({
    filaExcel, rut: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', fechaNacimiento: '', email: '', rol: 'Persona trabajadora', cargo: '', obra: '',
    supervisor: '', nivelEscolar: '', contactoEmergenciaNombre: '', contactoEmergenciaTelefono: '', contactoEmergenciaRelacion: '', cursos: '',
    errores, advertencias: [], estado, esDuplicado: false, obraIds: [], supervisorRutKey: null, ...campos,
});

async function revisar(page, filas) {
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
    }, admin);
    let confirmadas = null;
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data, status = 200) => ruta.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') return json({ success: true, data: { user: admin, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } } });
        if (url.pathname === '/personas/carga-masiva/validar') return json({ success: true, data: { filas, catalogos: CATALOGOS, resumen: {} } });
        if (url.pathname === '/personas/carga-masiva/confirmar') {
            confirmadas = JSON.parse(ruta.request().postData()).filas;
            return json({ success: true, data: { cargaId: 'c-1', encoladoIncompleto: false } }, 202);
        }
        if (url.pathname === '/personas/cargas') return json({ success: true, data: { cargas: [] } });
        return json({ success: true, data: [] });
    });
    await page.goto('/personas/carga-masiva');
    await page.locator('input[type=file]').setInputFiles({ name: 'personas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('xlsx') });
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('tbody tr')).toHaveCount(filas.length);
    return () => confirmadas;
}

const filaN = (page, n) => page.locator('tbody tr').filter({ has: page.getByLabel(`Seleccionar fila ${n}`) });
const fecha = (page, n) => filaN(page, n).locator('input[placeholder="AAAA-MM-DD"]');
const boton = (page) => page.locator('.cm-repisa .btn-primary');

test('la fecha que el servidor ya convirtió se muestra en año-mes-día', async ({ page }) => {
    await revisar(page, [fila(2, { rut: '11.111.111-1', nombre: 'Uno', fechaNacimiento: '1989-12-08' })]);
    await expect(fecha(page, 2)).toHaveValue('1989-12-08');
    await expect(boton(page)).toHaveText('Crear 1 persona');
});

test('la fecha mala que marca el servidor bloquea la fila y se ve en su celda', async ({ page }) => {
    const motivo = 'La fecha de nacimiento «31-02-1989» no existe en el calendario. Escríbela como año-mes-día (1989-12-08) o día-mes-año (08-12-1989).';
    await revisar(page, [fila(2, { rut: '11.111.111-1', nombre: 'Uno', fechaNacimiento: '31-02-1989' }, 'error', [motivo])]);
    await expect(fecha(page, 2)).toHaveClass(/cm-input--err/);
    await expect(filaN(page, 2)).toContainText(motivo);
    await expect(boton(page)).toHaveText('Crear 0 personas');
});

test('al corregir en la tabla: una fecha imposible bloquea; día-mes-año con barra se convierte al salir de la celda y entra convertida', async ({ page }) => {
    const confirmadas = await revisar(page, [
        fila(2, { rut: '11.111.111-1', nombre: 'Uno', fechaNacimiento: '1989-12-08' }),
        fila(3, { rut: '12.121.212-9', nombre: 'Dos' }),
    ]);
    await expect(boton(page)).toHaveText('Crear 2 personas');

    await fecha(page, 3).fill('31-02-1989');
    await expect(fecha(page, 3)).toHaveClass(/cm-input--err/);
    await expect(filaN(page, 3)).toContainText('«31-02-1989» no existe en el calendario');
    await expect(filaN(page, 3)).toContainText('año-mes-día (1989-12-08) o día-mes-año (08-12-1989)');
    await expect(boton(page)).toHaveText('Crear 1 persona');

    await fecha(page, 3).fill('08-12-89');
    await expect(filaN(page, 3)).toContainText('«08-12-89» no se entiende');

    await fecha(page, 3).fill(`01-01-${new Date().getFullYear() + 1}`);
    await expect(filaN(page, 3)).toContainText('La fecha de nacimiento no puede ser futura');

    await fecha(page, 3).fill('27/11/1982');
    await fecha(page, 3).blur();
    await expect(fecha(page, 3)).toHaveValue('1982-11-27');
    await expect(fecha(page, 3)).not.toHaveClass(/cm-input--err/);
    await expect(boton(page)).toHaveText('Crear 2 personas');

    await boton(page).click();
    await expect.poll(() => confirmadas()?.map((f) => f.fechaNacimiento)).toEqual(['1989-12-08', '1982-11-27']);
});
