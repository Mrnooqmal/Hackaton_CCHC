import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVIDOR = fileURLToPath(new URL('../servidor-local.mjs', import.meta.url));

const puertoLibre = () => new Promise((res) => {
    const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); });
});

async function levantar(t, ...opciones) {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'consola-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>prueba</title>');
    const puerto = await puertoLibre();
    const env = {
        ...process.env,
        AWS_PROFILE: 'perfil-que-no-debe-usarse',
        AWS_ACCESS_KEY_ID: 'AKIAEJEMPLONOREAL000',
        AWS_SECRET_ACCESS_KEY: 'secreto-que-no-debe-usarse',
        AWS_REGION: 'us-east-1',
        CONSOLA_USUARIOS: '',
        CONSOLA_FIRMA: '',
        CONSOLA_HASHES: '',
    };
    const proceso = spawn(process.execPath, [SERVIDOR, '--puerto', String(puerto), '--dist', dist, ...opciones], { env });
    let salida = '';
    let errores = '';
    proceso.stdout.on('data', (d) => { salida += d; });
    proceso.stderr.on('data', (d) => { errores += d; });
    const termino = new Promise((res) => proceso.on('exit', res));
    t.after(async () => {
        proceso.kill('SIGTERM');
        await termino;
        fs.rmSync(dist, { recursive: true, force: true });
    });

    const limite = Date.now() + 20000;
    while (!/Clave:\s+\S+/.test(salida)) {
        if (proceso.exitCode !== null) throw new Error(`el servidor terminó: ${errores}`);
        if (Date.now() > limite) throw new Error(`el servidor no arrancó: ${salida}${errores}`);
        await new Promise((r) => setTimeout(r, 100));
    }
    const clave = /Clave:\s+(\S+)/.exec(salida)[1];
    const base = `http://localhost:${puerto}`;
    const ingreso = await fetch(`${base}/consola/ingresar`, { method: 'POST', body: JSON.stringify({ usuario: 'prueba', clave }) });
    assert.equal(ingreso.status, 200);
    const { data: { token } } = await ingreso.json();
    const pedir = async (ruta) => {
        const r = await fetch(`${base}${ruta}`, { headers: { authorization: `Bearer ${token}` } });
        return { status: r.status, cuerpo: await r.json().catch(() => null) };
    };
    const registro = async () => {
        proceso.kill('SIGTERM');
        await termino;
        return { salida, errores };
    };
    return { base, pedir, registro };
}

function sinAws({ salida, errores }) {
    assert.doesNotMatch(errores, /LLAMADAS REALES A AWS|intentó llamar a AWS/, 'el servidor local intentó llegar a AWS');
    assert.doesNotMatch(salida, /FALLO_DEPENDENCIA/, `una dependencia falló: ${salida.split('\n').find((l) => l.includes('FALLO_DEPENDENCIA'))}`);
}

test('sin datos, los tickets y los agregados salen vacíos de la memoria, sin llegar a AWS', async (t) => {
    const s = await levantar(t);

    const tickets = await s.pedir('/consola/tickets');
    assert.equal(tickets.status, 200, `tickets respondió ${tickets.status}: ${JSON.stringify(tickets.cuerpo)}`);
    assert.deepEqual(tickets.cuerpo.data, { total: 0, tickets: [] });

    const agregados = await s.pedir('/consola/agregados');
    assert.equal(agregados.status, 200);
    assert.equal(agregados.cuerpo.data.global, null);

    assert.equal((await s.pedir('/consola/tickets/no-existe')).status, 404);
    assert.equal((await fetch(`${s.base}/datos/salud.json`)).status, 404);

    sinAws(await s.registro());
});

test('con --ejemplo se ven las cuatro pantallas con datos inventados y recientes', async (t) => {
    const s = await levantar(t, '--ejemplo');

    const tickets = await s.pedir('/consola/tickets');
    assert.equal(tickets.status, 200);
    assert.equal(tickets.cuerpo.data.total, 4);

    const detalle = await s.pedir('/consola/tickets/ejemplo-ticket-1');
    assert.equal(detalle.status, 200);
    assert.match(detalle.cuerpo.data.ticket.mensaje, /^Mensaje de ejemplo/);

    const agregados = await s.pedir('/consola/agregados');
    assert.equal(agregados.status, 200);
    assert.equal(agregados.cuerpo.data.empresas.length, 3);
    const horas = (Date.now() - Date.parse(agregados.cuerpo.data.global.calculadoEl)) / 3600000;
    assert.ok(horas > 0 && horas < 6, `los agregados de ejemplo se ven calculados hace ${horas.toFixed(1)} h`);

    const salud = await fetch(`${s.base}/datos/salud.json`);
    assert.equal(salud.status, 200);
    assert.equal((await salud.json()).ambientes.length, 2);

    sinAws(await s.registro());
});
