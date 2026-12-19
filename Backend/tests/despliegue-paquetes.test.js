const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const script = fs.readFileSync(path.join(RAIZ, 'infra', 'desplegar-backend.sh'), 'utf8');
const yml = fs.readFileSync(path.join(RAIZ, 'Backend', 'serverless.yml'), 'utf8');

const HANDLER = 'exports.preflight = async () => ({ statusCode: 204 });\n';
const RESPONSE = 'exports.ok = (b) => ({ statusCode: 200, body: JSON.stringify(b) });\n';

function packageCheck() {
    const start = script.indexOf('FN_CORS=');
    const end = script.indexOf('\n', script.indexOf('echo "Desplegado $SHA'));
    assert.ok(start > 0 && end > start, 'the package check is in desplegar-backend.sh');
    return script.slice(start, end);
}

function buildZip(dir, name, files) {
    const src = path.join(dir, `${name}-src`);
    for (const [rel, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
        fs.writeFileSync(path.join(src, rel), body);
    }
    const zip = path.join(dir, `${name}.zip`);
    execFileSync('zip', ['-q', '-r', zip, '.'], { cwd: src });
    return zip;
}

function runCheck({ commonShas, corsFiles, corsShaOverride } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paquetes-'));
    try {
        const backend = path.join(dir, 'tmp', 'wt', 'Backend');
        fs.mkdirSync(path.join(backend, 'handlers', 'cors'), { recursive: true });
        fs.mkdirSync(path.join(backend, 'lib', 'utils'), { recursive: true });
        fs.writeFileSync(path.join(backend, 'handlers', 'cors', 'handler.js'), HANDLER);
        fs.writeFileSync(path.join(backend, 'lib', 'utils', 'response.js'), RESPONSE);
        execFileSync('git', ['init', '-q'], { cwd: backend });
        execFileSync('git', ['add', '-A'], { cwd: backend });

        const zip = buildZip(dir, 'cors', corsFiles || {
            'handlers/cors/handler.js': HANDLER,
            'lib/utils/response.js': RESPONSE,
        });
        const bytes = fs.readFileSync(zip);
        const sha = corsShaOverride || crypto.createHash('sha256').update(bytes).digest('base64');
        const shas = (commonShas || ['COMMON', 'COMMON', 'COMMON']).join('\t');

        const bin = path.join(dir, 'bin');
        fs.mkdirSync(bin);
        fs.writeFileSync(path.join(bin, 'aws'), [
            '#!/bin/bash',
            'args="$*"',
            'case "$1 $2" in',
            '  "lambda list-functions")',
            `    if [[ "$args" == *"FunctionName!='BuildAndServe-dev-corsPreflight'"* ]]; then printf '%s\\n' '${shas}'; else printf '%s\\tCORS\\n' '${shas}'; fi ;;`,
            '  "lambda get-function")',
            `    if [[ "$args" == *CodeSize* ]]; then printf '%s\\t%s\\n' ${bytes.length} '${sha}'; else echo 'file://${zip}'; fi ;;`,
            'esac',
        ].join('\n'), { mode: 0o755 });
        fs.writeFileSync(path.join(bin, 'curl'), [
            '#!/bin/bash',
            'out=""; url=""',
            'while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -C|--connect-timeout|--max-time) shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done',
            'cp "${url#file://}" "$out"',
        ].join('\n'), { mode: 0o755 });

        const body = `set -euo pipefail\nsource "${path.join(RAIZ, 'infra', 'descarga.sh')}"\nSTAGE=dev\nSHA=abc123\nTMP="${path.join(dir, 'tmp')}"\n${packageCheck()}`;
        return spawnSync('bash', ['-c', body], {
            encoding: 'utf8',
            env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DESCARGA_INTENTOS: '2', DESCARGA_TIEMPO: '5' },
        });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('corsPreflight is left out of the shared-package comparison and its own package is verified', () => {
    const r = runCheck();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /un paquete común, y BuildAndServe-dev-corsPreflight con su paquete propio/);
});

test('the deploy fails when the other functions do not share one package', () => {
    const r = runCheck({ commonShas: ['COMMON', 'OTHER', 'COMMON'] });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no comparten un mismo paquete \(2 distintos, sin contar BuildAndServe-dev-corsPreflight\)/);
});

test('the deploy fails when the corsPreflight package carries a file it should not', () => {
    const r = runCheck({ corsFiles: {
        'handlers/cors/handler.js': HANDLER,
        'lib/utils/response.js': RESPONSE,
        'lib/credenciales.js': 'module.exports = {};\n',
    } });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no trae exactamente los archivos esperados/);
});

test('the deploy fails when a corsPreflight file differs from the commit', () => {
    const r = runCheck({ corsFiles: {
        'handlers/cors/handler.js': HANDLER.replace('204', '500'),
        'lib/utils/response.js': RESPONSE,
    } });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /DISTINTO en BuildAndServe-dev-corsPreflight: handlers\/cors\/handler\.js/);
});

test('the deploy fails when the downloaded corsPreflight package does not match its hash', () => {
    const r = runCheck({ corsShaOverride: 'not-the-hash' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no tiene la huella de la función/);
});

test('the files the check expects are the ones serverless.yml packages for corsPreflight', () => {
    const start = yml.indexOf('  corsPreflight:');
    const block = yml.slice(start, yml.indexOf('    events:', start));
    const patterns = [...block.matchAll(/^\s+- (.+)$/gm)].map((m) => m[1].replace(/^'|'$/g, ''));
    assert.deepEqual(patterns, ['!**', 'handlers/cors/**', 'lib/utils/response.js']);
    assert.match(packageCheck(), /git ls-files handlers\/cors; echo lib\/utils\/response\.js;/);
});
