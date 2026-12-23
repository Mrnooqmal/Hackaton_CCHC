const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BACKEND = path.join(__dirname, '..');

function run(extraArgs) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'licencia-'));
    try {
        fs.writeFileSync(path.join(dir, 'aws'), '#!/bin/sh\necho "{}"\n', { mode: 0o755 });
        const out = path.join(dir, 'llamadas.jsonl');
        fs.writeFileSync(out, '');
        const r = spawnSync(process.execPath, [
            '--require', './tests/sin-aws.js',
            '--require', './tests/license-script-stub.js',
            'scripts/emitir-licencia.js', '--stage', 'dev', '--email', 'admin@empresa.example',
            ...extraArgs,
        ], {
            cwd: BACKEND,
            encoding: 'utf8',
            env: {
                ...process.env,
                PATH: `${dir}:${process.env.PATH}`,
                AWS_PROFILE: 'prueba',
                FRONTEND_URL: 'https://dev.example',
                LICENSE_STUB_OUT: out,
            },
        });
        const calls = fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        return { ...r, calls };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('--sin-correo issues the license without sending the email and prints the link once', () => {
    const r = run(['--sin-correo', '--confirmar']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.calls.map((c) => c.call), ['emitir']);
    assert.match(r.stdout, /Entrega:\s+enlace en esta terminal \(sin correo\)/);
    assert.equal(r.stdout.split('https://dev.example/onboarding?token=token-de-prueba').length - 1, 1);
    assert.doesNotMatch(r.stdout, /El correo NO se envió/);
});

test('without --sin-correo the email is sent and the link is not printed', () => {
    const r = run(['--confirmar']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.calls.map((c) => c.call), ['emitir', 'correo']);
    assert.match(r.stdout, /Enlace enviado a:\s+admin@empresa\.example/);
    assert.doesNotMatch(r.stdout, /onboarding\?token=/);
});

test('--sin-correo without --confirmar is still a dry run', () => {
    const r = run(['--sin-correo']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.calls, []);
    assert.match(r.stdout, /Ensayo: los datos son válidos y no se escribió nada/);
});

test('the help lists --sin-correo', () => {
    const r = spawnSync(process.execPath, ['scripts/emitir-licencia.js', '--help'], { cwd: BACKEND, encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /--sin-correo/);
});
