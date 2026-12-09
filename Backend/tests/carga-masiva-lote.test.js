const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cargarTs } = require('./cargar-ts');

const { aplicarEnLote, filasConProblemas, marcarIncluidas, revalidar, valorObras, supervisoresDisponibles } = cargarTs('cargaMasivaLote.ts');

const CAT = {
    roles: ['Persona trabajadora', 'Supervisor', 'Prevencionista'],
    cargos: ['Maestro', 'Jornal', 'Capataz'],
    obras: [
        { label: 'Edificio Norte (EN-1)', codigo: 'EN-1', obraId: 'o-norte' },
        { label: 'Torre Sur (TS-2)', codigo: 'TS-2', obraId: 'o-sur' },
        { label: 'Casa, Lo Barnechea', codigo: null, obraId: 'o-casa' },
    ],
    supervisores: [{ rut: '11.111.111-1', nombre: 'Sara Supervisora', enSistema: true }],
};

const fila = (filaExcel, campos) => ({
    filaExcel,
    rut: '', nombre: '', rol: '', cargo: '', obra: '', supervisor: '',
    estado: 'ok', errores: [], advertencias: [], esDuplicado: false, obraIds: [], supervisorRutKey: null,
    incluir: true, _origRut: campos.rut || '', _origTenantDup: false,
    ...campos,
});

const lote = () => {
    const filas = [
        fila(2, { rut: '12.345.678-5', nombre: 'Ana', rol: 'Persona trabajadora', obra: 'Obra que no existe', supervisor: '9.999.999-3' }),
        fila(3, { rut: '22.222.222-2', nombre: 'Beto', rol: '', incluir: false }),
        fila(4, { rut: '33.333.333-3', nombre: 'Carla', rol: 'Persona trabajadora', obra: 'EN-1', supervisor: '11.111.111-1', cargo: 'Maestro' }),
    ];
    return revalidar(filas, CAT);
};

const de = (rows, n) => rows.find((r) => r.filaExcel === n);

test('el lote de partida trae una advertencia, un error y una fila lista', () => {
    const rows = lote();
    assert.equal(de(rows, 2).estado, 'advertencia');
    assert.equal(de(rows, 3).estado, 'error');
    assert.equal(de(rows, 4).estado, 'ok');
    assert.deepEqual(filasConProblemas(rows), [2, 3]);
});

test('aplicar obra y supervisor a las seleccionadas revalida y solo toca esas filas', () => {
    const rows = lote();
    const obra = valorObras(['o-norte', 'o-sur'], CAT);
    assert.equal(obra, 'EN-1, TS-2');
    const r = aplicarEnLote(rows, new Set([2]), { obra, supervisor: '11.111.111-1' }, CAT);
    assert.equal(de(r, 2).obra, 'EN-1, TS-2');
    assert.equal(de(r, 2).supervisor, '11.111.111-1');
    assert.equal(de(r, 2).estado, 'ok');
    assert.deepEqual(de(r, 2).advertencias, []);
    assert.deepEqual(de(r, 4), de(rows, 4));
    assert.equal(de(r, 3).estado, 'error');
});

test('una fila que deja de tener error queda incluida, como si hubiera venido así en el Excel', () => {
    const r = aplicarEnLote(lote(), new Set([3]), { rol: 'Persona trabajadora' }, CAT);
    assert.equal(de(r, 3).estado, 'ok');
    assert.equal(de(r, 3).incluir, true);
});

test('aplicar a toda la columna cambia todas las filas y conserva lo corregido a mano', () => {
    const rows = lote().map((r) => (r.filaExcel === 2 ? { ...r, nombre: 'Ana María' } : r));
    const r = aplicarEnLote(rows, 'todas', { cargo: 'Capataz' }, CAT);
    assert.deepEqual(r.map((x) => x.cargo), ['Capataz', 'Capataz', 'Capataz']);
    assert.equal(de(r, 2).nombre, 'Ana María');
    assert.equal(de(r, 2).obra, 'Obra que no existe');
    assert.equal(de(r, 2).estado, 'advertencia');
});

test('un rol que no existe en la empresa deja la fila con error y no se incluye', () => {
    const r = aplicarEnLote(lote(), new Set([4]), { rol: 'Gerente' }, CAT);
    assert.equal(de(r, 4).estado, 'error');
    assert.match(de(r, 4).errores[0], /no existe en la empresa/);
});

test('una obra con coma en el nombre se escribe por su id para que no se parta', () => {
    const obra = valorObras(['o-casa'], CAT);
    assert.equal(obra, 'o-casa');
    const r = aplicarEnLote(lote(), new Set([2]), { obra, supervisor: '11.111.111-1' }, CAT);
    assert.equal(de(r, 2).estado, 'ok');
});

test('volver a incluir una fila con el mismo RUT que otra la marca como duplicada', () => {
    const rows = revalidar([
        fila(2, { rut: '12.345.678-5', nombre: 'Ana', rol: 'Persona trabajadora' }),
        fila(3, { rut: '12.345.678-5', nombre: 'Ana bis', rol: '', incluir: false }),
    ], CAT);
    const r = aplicarEnLote(rows, new Set([3]), { rol: 'Persona trabajadora' }, CAT);
    assert.ok(de(r, 3).errores.includes('RUT duplicado en el archivo'));
    assert.ok(de(r, 2).errores.includes('RUT duplicado en el archivo'));
});

test('excluir e incluir en lote cambia solo las seleccionadas, y una fila con error no se incluye', () => {
    const rows = lote();
    const fuera = marcarIncluidas(rows, new Set([2, 4]), false, CAT);
    assert.deepEqual(fuera.map((r) => [r.filaExcel, r.incluir]), [[2, false], [3, false], [4, false]]);
    const dentro = marcarIncluidas(fuera, new Set([2, 3, 4]), true, CAT);
    assert.deepEqual(dentro.map((r) => [r.filaExcel, r.incluir]), [[2, true], [3, false], [4, true]]);
});

test('incluir en lote una fila con el mismo RUT que otra la marca como duplicada', () => {
    const rows = revalidar([
        fila(2, { rut: '12.345.678-5', nombre: 'Ana', rol: 'Persona trabajadora' }),
        fila(3, { rut: '12.345.678-5', nombre: 'Ana bis', rol: 'Persona trabajadora', incluir: false }),
    ], CAT);
    assert.equal(de(rows, 3).estado, 'ok');
    const r = marcarIncluidas(rows, new Set([3]), true, CAT);
    assert.ok(de(r, 2).errores.includes('RUT duplicado en el archivo'));
});

const CAT_CAPATAZ = { ...CAT, roles: ['Persona trabajadora', 'Capataz'], rolesSupervisor: ['Capataz'], supervisores: [] };
const cuadrilla = (extraSupervisor = {}) => [
    fila(2, { rut: '12.345.678-5', nombre: 'Ana', rol: 'Persona trabajadora', obra: 'EN-1', supervisor: '33.333.333-3' }),
    fila(3, { rut: '33.333.333-3', nombre: 'Carla', rol: 'Capataz', obra: 'EN-1', ...extraSupervisor }),
];

test('un rol de supervisor renombrado se reconoce por lo que declara el servidor, no por llamarse Supervisor', () => {
    const rows = revalidar(cuadrilla(), CAT_CAPATAZ);
    assert.deepEqual(de(rows, 2).advertencias, []);
    assert.equal(de(rows, 2).estado, 'ok');
});

test('sin la lista del servidor se mantiene la regla anterior: solo el rol llamado Supervisor', () => {
    const sinLista = { ...CAT_CAPATAZ, rolesSupervisor: undefined };
    assert.match(revalidar(cuadrilla(), sinLista)[0].advertencias[0], /no está en este archivo ni en la empresa/);
    assert.deepEqual(revalidar(cuadrilla({ rol: 'Supervisor' }), { ...sinLista, roles: ['Persona trabajadora', 'Supervisor'] })[0].advertencias, []);
});

test('un supervisor del archivo que se excluye deja de contar, aunque el servidor lo haya ofrecido al validar', () => {
    const cat = { ...CAT_CAPATAZ, supervisores: [{ rut: '33.333.333-3', nombre: 'Carla', enSistema: false }] };
    const rows = revalidar(cuadrilla({ incluir: false }), cat);
    assert.match(de(rows, 2).advertencias[0], /no está en este archivo ni en la empresa/);
    assert.equal(supervisoresDisponibles(rows, cat).size, 0);
});

test('un supervisor que ya está en la empresa cuenta aunque no venga en el archivo', () => {
    const rows = revalidar([fila(2, { rut: '12.345.678-5', nombre: 'Ana', rol: 'Persona trabajadora', obra: 'EN-1', supervisor: '11.111.111-1' })], CAT);
    assert.deepEqual(rows[0].advertencias, []);
});

test('con supervisor pero sin obra reconocida se avisa que la cuadrilla no se arma', () => {
    const rows = revalidar([fila(2, { rut: '12.345.678-5', nombre: 'Ana', rol: 'Persona trabajadora', obra: '', supervisor: '11.111.111-1' })], CAT);
    assert.deepEqual(rows[0].advertencias, ['Sin obra no se puede armar la cuadrilla: quedará sin supervisor']);
});
