import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const admin = {
    personaId: 'p-1', tenantId: 't-1', rut: '12.345.678-5', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin',
    permisos: ['personas.crear', 'personas.ver'], habilitado: true, passwordTemporal: false, pinConfigurado: true,
};
const CATALOGOS = {
    roles: ['Administrador', 'Jefe de Obra', 'Prevencionista', 'Supervisor', 'Persona trabajadora'],
    rolesSupervisor: ['Supervisor'], cargos: [], obras: [],
    supervisores: [{ rut: '26443156-5', nombre: 'Lucía Lopez', enSistema: false }],
};
const fila = (filaExcel, campos, estado = 'ok', errores = [], advertencias = []) => ({
    filaExcel, rut: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', fechaNacimiento: '', email: '', rol: '', cargo: '', obra: '',
    supervisor: '', nivelEscolar: '', contactoEmergenciaNombre: '', contactoEmergenciaTelefono: '', contactoEmergenciaRelacion: '', cursos: '',
    errores, advertencias, estado, esDuplicado: false, obraIds: [], supervisorRutKey: null, ...campos,
});
const MIRIAN = { rut: '26474349-4', nombre: 'Mirian', apellidoPaterno: 'Perez', apellidoMaterno: 'Soto', rol: 'Persona trabajadora', supervisor: '26443156-5', supervisorRutKey: '264431565' };
const LUCIA = { rut: '26443156-5', nombre: 'Lucía', apellidoPaterno: 'Lopez', apellidoMaterno: 'Diaz', rol: 'Supervisor' };
const SIN_OBRA = 'Sin obra no se puede armar la cuadrilla: quedará sin supervisor';

async function revisar(page, filas) {
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
    }, admin);
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') return json({ success: true, data: { user: admin, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } } });
        if (url.pathname === '/personas/carga-masiva/validar') return json({ success: true, data: { filas, catalogos: CATALOGOS, resumen: {} } });
        if (url.pathname === '/personas/cargas') return json({ success: true, data: { cargas: [] } });
        return json({ success: true, data: [] });
    });
    await page.goto('/personas/carga-masiva');
    await page.locator('input[type=file]').setInputFiles({ name: 'personas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('xlsx') });
    await page.locator('form button[type=submit]').click();
    await expect(page.locator('tbody tr')).toHaveCount(2);
}

const filaN = (page, n) => page.locator('tbody tr').filter({ has: page.getByLabel(`Seleccionar fila ${n}`) });
const boton = (page) => page.locator('.cm-repisa .btn-primary');
const pie = (page) => page.locator('.cm-repisa-hint');

test('reporte de dev: Mirian y su supervisora Lucía, sin errores, entran las dos y el pie dice lo mismo que el botón', async ({ page }) => {
    await revisar(page, [fila(2, MIRIAN, 'advertencia', [], [SIN_OBRA]), fila(3, LUCIA)]);
    await expect(page.locator('.cm-nocarga')).toHaveCount(0);
    await expect(boton(page)).toHaveText('Crear 2 personas');
    await expect(pie(page)).toHaveText('Ninguna fila queda fuera.');
    await expect(page.getByText(/no está en este archivo ni en la empresa/)).toHaveCount(0);
    await expect(page.locator('.cm-cuadrillas')).toHaveCount(0);
});

test('reporte de dev: las dos filas llegan con error de rol, se corrigen en la tabla y entran solas', async ({ page }) => {
    await revisar(page, [
        fila(2, { ...MIRIAN, rol: 'Trabajadora' }, 'error', ['El rol "Trabajadora" no existe en la empresa']),
        fila(3, { ...LUCIA, rol: 'Supervisora' }, 'error', ['El rol "Supervisora" no existe en la empresa']),
    ]);
    await expect(boton(page)).toHaveText('Crear 0 personas');
    await expect(pie(page)).toHaveText('Quedan fuera 2 filas: 2 con error (corrígelas aquí mismo).');

    await filaN(page, 2).locator('select').first().selectOption('Persona trabajadora');
    await filaN(page, 3).locator('select').first().selectOption('Supervisor');

    await expect(page.locator('.cm-nocarga')).toHaveCount(0);
    await expect(boton(page)).toHaveText('Crear 2 personas');
    await expect(pie(page)).toHaveText('Ninguna fila queda fuera.');
    await expect(page.getByText(/no está en este archivo ni en la empresa/)).toHaveCount(0);
});

test('reporte de dev: excluir la fila de la supervisora se ve, se explica y se deshace desde la misma fila', async ({ page }) => {
    await revisar(page, [fila(2, MIRIAN, 'advertencia', [], [SIN_OBRA]), fila(3, LUCIA)]);
    await page.getByLabel('Seleccionar fila 3').check();
    await page.getByRole('button', { name: 'Excluir de la carga' }).click();

    await expect(filaN(page, 3).locator('.cm-nocarga')).toContainText('Excluida por ti');
    await expect(filaN(page, 3)).toContainText('No se carga porque la excluiste de la carga.');
    await expect(boton(page)).toHaveText('Crear 1 persona');
    await expect(pie(page)).toHaveText('Queda fuera 1 fila: 1 excluida por ti.');
    await expect(page.locator('.cm-cuadrillas')).toContainText('Fila 2 (Mirian Perez): El supervisor 26443156-5 está en la fila 3, pero esa fila está excluida de la carga. Inclúyela para que se arme la cuadrilla.');
    await expect(filaN(page, 2).locator('input[value="26443156-5"]')).toHaveClass(/cm-input--adv/);
    await expect(filaN(page, 2).locator('input[value="26474349-4"]')).not.toHaveClass(/cm-input--adv/);

    await page.getByRole('button', { name: 'Incluir la fila 3 en la carga' }).click();
    await expect(page.locator('.cm-nocarga')).toHaveCount(0);
    await expect(boton(page)).toHaveText('Crear 2 personas');
    await expect(page.locator('.cm-cuadrillas')).toHaveCount(0);
});

test('un supervisor que no está en el archivo marca la celda del supervisor, no la del RUT de la persona', async ({ page }) => {
    await revisar(page, [fila(2, { ...MIRIAN, supervisor: '11.111.111-1' }, 'advertencia', [], [SIN_OBRA]), fila(3, LUCIA)]);
    await expect(filaN(page, 2).locator('input[value="11.111.111-1"]')).toHaveClass(/cm-input--adv/);
    await expect(filaN(page, 2).locator('input[value="26474349-4"]')).not.toHaveClass(/cm-input--adv/);
    await expect(page.locator('.cm-cuadrillas')).toContainText('Fila 2 (Mirian Perez): El supervisor con RUT 11.111.111-1 no está en este archivo ni en la empresa. Agrega su fila con rol de supervisor o corrige el RUT.');
});
