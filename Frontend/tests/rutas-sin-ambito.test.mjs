import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esRutaSinAmbito } from '../src/utils/rutasSinAmbito.ts';

test('esRutaSinAmbito: /equipo vale igual con mayúsculas o barra final', () => {
    for (const ruta of ['/equipo', '/Equipo', '/EQUIPO', '/equipo/', '/Equipo/']) {
        assert.equal(esRutaSinAmbito(ruta), true, ruta);
    }
});

test('esRutaSinAmbito: el resto de las rutas públicas también ignora mayúsculas', () => {
    assert.equal(esRutaSinAmbito('/About'), true);
    assert.equal(esRutaSinAmbito('/Login'), true);
    assert.equal(esRutaSinAmbito('/Seleccionar-Obra'), true);
});

test('esRutaSinAmbito: las rutas de la plataforma siguen exigiendo ámbito', () => {
    for (const ruta of ['/', '/personas', '/Personas', '/equipos', '/equipo/otra', '/manual']) {
        assert.equal(esRutaSinAmbito(ruta), false, ruta);
    }
});
