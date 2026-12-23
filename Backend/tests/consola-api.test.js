// El ingreso a la consola de administracion: docs/consola-login.md.
//
// La consola ve los conteos de TODAS las constructoras, asi que su puerta tiene
// que resistir lo que una puerta resiste: que no diga que usuarios existen, que
// un token no se pueda fabricar ni estirar, y que la ruta de datos no responda
// sin sesion aunque alguien le saque el autorizador.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const sesion = require('../lib/consola/sesion');
const credenciales = require('../lib/credenciales');
const api = require('../handlers/consola/api');
const autorizador = require('../handlers/consola/autorizador');

const YML = fs.readFileSync(path.join(__dirname, '..', 'serverless.yml'), 'utf8');
const SECRETO = 'secreto-de-prueba-largo';

const pedido = (metodo, ruta, { cuerpo, token } = {}) => ({
    requestContext: { http: { method: metodo } },
    rawPath: ruta,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
});
const cuerpoDe = (r) => JSON.parse(r.body);

/* ─── El token ───────────────────────────────────────────────────────────── */

test('un token emitido se lee, y solo con su secreto', () => {
    const t = sesion.emitir('adrean', SECRETO);
    assert.equal(sesion.leer(t, SECRETO).usuario, 'adrean');
    assert.equal(sesion.leer(t, 'otro-secreto').usuario, null);
    assert.equal(sesion.leer(t, 'otro-secreto').motivo, 'firma inválida');
});

test('un token no se puede fabricar sin el secreto', () => {
    // Sin firma válida, el contenido no importa: es lo único que separa a
    // cualquiera de entrar escribiendo un usuario en base64.
    const falso = Buffer.from(JSON.stringify({ u: 'adrean', exp: 9999999999 }), 'utf8').toString('base64url');
    for (const t of [falso, `${falso}.`, `${falso}.firma-inventada`, `${falso}.${'A'.repeat(43)}`]) {
        assert.equal(sesion.leer(t, SECRETO).usuario, null, `pasó con ${t.slice(-20)}`);
    }
});

test('cambiar el usuario del token invalida la firma', () => {
    const t = sesion.emitir('benjamin', SECRETO);
    const [, firma] = t.split('.');
    const otro = Buffer.from(JSON.stringify({ u: 'adrean', exp: 9999999999 }), 'utf8').toString('base64url');
    assert.equal(sesion.leer(`${otro}.${firma}`, SECRETO).usuario, null);
});

test('el token vence, y el vencimiento no se puede estirar', () => {
    const ahora = Date.now();
    const t = sesion.emitir('adrean', SECRETO, ahora);
    assert.equal(sesion.leer(t, SECRETO, ahora + 7 * 3600 * 1000).usuario, 'adrean');
    assert.equal(sesion.leer(t, SECRETO, ahora + 9 * 3600 * 1000).motivo, 'vencido');
    assert.equal(sesion.DURACION_HORAS, 8, 'la jornada son 8 horas; subirlo alarga la vida de un token robado');
});

test('sin secreto configurado no se lee ningún token', () => {
    // Si una variable faltante dejara pasar, un despliegue mal configurado
    // abriría la consola en vez de cerrarla. Y no alcanza con probar una firma
    // cualquiera: con secreto vacío, la firma «correcta» la puede calcular
    // cualquiera, así que se prueba justo esa — un token fabricado con el
    // secreto vacío, que es lo que haría quien sepa que la variable falta.
    const forjado = (() => {
        const crypto = require('node:crypto');
        const cuerpo = Buffer.from(JSON.stringify({ u: 'adrean', exp: 9999999999 }), 'utf8').toString('base64url');
        return `${cuerpo}.${crypto.createHmac('sha256', '').update(cuerpo).digest('base64url')}`;
    })();
    assert.equal(sesion.leer(forjado, '').usuario, null, 'con el secreto vacío, cualquiera forja un token válido');
    assert.equal(sesion.leer('lo-que-sea.firma', '').usuario, null);
    assert.throws(() => sesion.emitir('adrean', ''), /secreto/);
});

test('la comparación de firmas mira la firma entera, no un prefijo', () => {
    // Igual que en la puerta de CloudFront: debilitar la comparación no hace
    // fallar nada si todas las firmas de prueba difieren desde el principio.
    // Así que se prueba la comparación sola, posición por posición.
    const firma = 'a'.repeat(43);
    assert.equal(sesion.igual(firma, firma), true);
    for (let i = 0; i < firma.length; i++) {
        const otra = `${firma.slice(0, i)}b${firma.slice(i + 1)}`;
        assert.equal(sesion.igual(firma, otra), false, `acepta una firma que difiere en la posición ${i}`);
    }
    assert.equal(sesion.igual(firma, firma.slice(0, 20)), false, 'acepta una firma truncada');
    assert.equal(sesion.igual(firma, `${firma}xx`), false, 'acepta una firma con cola');
});

test('la lista de usuarios sobrevive a un hash de scrypt de verdad', async () => {
    // El hash lleva comas adentro: `$scrypt$ln=15,r=8,p=1,pv=0$sal$clave`. Con
    // coma como separador, cada hash se partía en pedazos y NADIE podía entrar,
    // con un mensaje de «clave incorrecta» que no apuntaba a nada. Por eso esta
    // prueba usa un hash real y no uno inventado.
    const h1 = await credenciales.hashear('uno', 'consola:a');
    const h2 = await credenciales.hashear('dos', 'consola:b');
    assert.ok(h1.includes(','), 'el formato del hash cambió: revisar el separador');

    const m = sesion.usuariosDe(`a:${h1};b:${h2}`);
    assert.deepEqual([...m.keys()], ['a', 'b']);
    assert.equal(m.get('a'), h1, 'el hash llegó cortado');
    assert.equal((await credenciales.verificar('uno', m.get('a'), 'consola:a')).valido, true);

    // Y en varias líneas, que es como se escribe cómodo en un archivo de entorno.
    assert.equal(sesion.usuariosDe(`a:${h1}\nb:${h2}`).size, 2);
});

/* ─── El ingreso ─────────────────────────────────────────────────────────── */

test('sin usuarios configurados nadie entra, y lo dice', async () => {
    const antes = process.env.CONSOLA_USUARIOS;
    process.env.CONSOLA_USUARIOS = '';
    process.env.CONSOLA_FIRMA = SECRETO;
    const r = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'a', clave: 'b' } }));
    assert.equal(r.statusCode, 503);
    process.env.CONSOLA_USUARIOS = antes;
});

test('el ingreso responde lo mismo con usuario inexistente que con clave mala', async (t) => {
    // Si respondiera distinto, probando usuarios se averigua cuáles existen.
    const hash = await credenciales.hashear('la-correcta', 'consola:adrean');
    process.env.CONSOLA_USUARIOS = `adrean:${hash}`;
    process.env.CONSOLA_FIRMA = SECRETO;

    const malaClave = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'adrean', clave: 'otra' } }));
    const noExiste = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'fantasma', clave: 'otra' } }));

    assert.equal(malaClave.statusCode, 401);
    assert.equal(noExiste.statusCode, 401);
    assert.deepEqual(cuerpoDe(malaClave), cuerpoDe(noExiste), 'las dos respuestas tienen que ser idénticas');
});

test('un usuario inexistente igual paga el scrypt, para no delatarse por el tiempo', async () => {
    const hash = await credenciales.hashear('la-correcta', 'consola:adrean');
    process.env.CONSOLA_USUARIOS = `adrean:${hash}`;
    process.env.CONSOLA_FIRMA = SECRETO;
    await api._interno.senuelo();   // el señuelo se calcula una vez por contenedor

    const medir = async (usuario) => {
        const t0 = process.hrtime.bigint();
        await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario, clave: 'otra' } }));
        return Number(process.hrtime.bigint() - t0) / 1e6;
    };
    const real = await medir('adrean');
    const fantasma = await medir('fantasma');

    // No se exige igualdad: se exige el mismo orden de magnitud. Sin señuelo la
    // diferencia es ~100x, que es lo que delata.
    const razon = Math.max(real, fantasma) / Math.max(1, Math.min(real, fantasma));
    assert.ok(razon < 5, `uno tardó ${razon.toFixed(1)}x más que el otro (real ${real.toFixed(0)} ms, fantasma ${fantasma.toFixed(0)} ms)`);
});

test('con la clave correcta entrega un token que sirve', async () => {
    const hash = await credenciales.hashear('la-correcta', 'consola:adrean');
    process.env.CONSOLA_USUARIOS = `adrean:${hash}`;
    process.env.CONSOLA_FIRMA = SECRETO;

    const r = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'ADREAN', clave: 'la-correcta' } }));
    assert.equal(r.statusCode, 200);
    const { data } = cuerpoDe(r);
    assert.equal(data.usuario, 'adrean', 'el usuario no distingue mayúsculas');
    assert.equal(sesion.leer(data.token, SECRETO).usuario, 'adrean');
    assert.equal(r.headers['Cache-Control'], 'no-store', 'un token no se guarda en ninguna caché');
});

test('la clave de un usuario no sirve para el otro', async () => {
    const h1 = await credenciales.hashear('clave-uno', 'consola:adrean');
    const h2 = await credenciales.hashear('clave-dos', 'consola:benjamin');
    process.env.CONSOLA_USUARIOS = `adrean:${h1};benjamin:${h2}`;
    process.env.CONSOLA_FIRMA = SECRETO;

    const cruzada = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'adrean', clave: 'clave-dos' } }));
    assert.equal(cruzada.statusCode, 401);
    const propia = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'benjamin', clave: 'clave-dos' } }));
    assert.equal(propia.statusCode, 200);
});

/* ─── La ruta de datos ───────────────────────────────────────────────────── */

test('los agregados no se entregan sin sesión', async () => {
    process.env.CONSOLA_FIRMA = SECRETO;
    for (const token of [undefined, 'inventado', 'a.b', sesion.emitir('adrean', 'otro-secreto')]) {
        const r = await api.enrutar(pedido('GET', '/consola/agregados', { token }));
        assert.equal(r.statusCode, 401, `entró con ${String(token).slice(0, 18)}`);
    }
});

test('todo lo que no es el ingreso pasa por el autorizador', () => {
    // Una sola ruta comodín para lo autenticado: cada ruta cuesta 2 recursos y
    // el margen del stack está en ~12. API Gateway prefiere la ruta exacta
    // sobre el comodín, así que el ingreso sigue siendo el único sin
    // autorizador.
    const bloque = YML.slice(YML.indexOf('  consolaApi:'), YML.indexOf('# Suggestions'));
    const ingresar = bloque.slice(bloque.indexOf('/consola/ingresar'), bloque.indexOf('/consola/{proxy+}'));
    const resto = bloque.slice(bloque.indexOf('/consola/{proxy+}'));
    assert.ok(!/authorizer/.test(ingresar), 'el ingreso no puede exigir una sesión: la emite');
    assert.match(resto, /method: ANY\s*\n\s*authorizer:\s*\n\s*name: sesionConsola/,
        'el comodín quedó sin autorizador: dejaría abiertos los tickets');
    assert.match(YML, /consolaAuthorizer:\s*\n\s*handler: handlers\/consola\/autorizador\.autorizar/);
});

test('el preflight del prefijo lo responde el handler de preflight, sin autorizador', () => {
    // Con `ANY`, el OPTIONS del navegador cae en la ruta autenticada y responde
    // 401: el preflight no lleva cabecera Authorization, así que el navegador
    // bloquea la petición entera y el fetch falla con «Failed to fetch». Es el
    // incidente que corsPreflight existe para evitar.
    // Acotado al bloque de corsPreflight y no hasta cualquier función de más
    // abajo: si no, el `authorizer` de otro módulo haría pasar la prueba.
    const desde = YML.indexOf('  corsPreflight:');
    const siguiente = /\n {2}[a-zA-Z][A-Za-z0-9]*:\n/.exec(YML.slice(desde + 10));
    const pre = YML.slice(desde, desde + 10 + siguiente.index);
    assert.ok(pre.includes('handlers/cors/handler.preflight'), 'no aislé el bloque del preflight');
    assert.match(pre, /path: \/consola\/\{proxy\+\}\s*\n\s*method: options/i,
        'falta el preflight de /consola: el navegador no podría llamar a la API');
    assert.ok(!/authorizer/.test(pre.slice(pre.indexOf('/consola/{proxy+}'))),
        'el preflight con autorizador responde 401 y rompe todo');
});

test('el autorizador niega lo que no sea un token vigente', async () => {
    process.env.CONSOLA_FIRMA = SECRETO;
    const niega = async (cab) => (await autorizador.autorizar({ headers: cab ? { authorization: cab } : {} })).isAuthorized;
    assert.equal(await niega(undefined), false);
    assert.equal(await niega('Bearer '), false);
    assert.equal(await niega('Basic abc'), false);
    assert.equal(await niega(`Bearer ${sesion.emitir('adrean', 'otro')}`), false);

    const ok = await autorizador.autorizar({ headers: { authorization: `Bearer ${sesion.emitir('adrean', SECRETO)}` } });
    assert.equal(ok.isAuthorized, true);
    assert.equal(ok.context.usuario, 'adrean');
});

test('sin CONSOLA_FIRMA el autorizador no deja pasar a nadie', async () => {
    const antes = process.env.CONSOLA_FIRMA;
    process.env.CONSOLA_FIRMA = '';
    const r = await autorizador.autorizar({ headers: { authorization: `Bearer ${sesion.emitir('adrean', SECRETO)}` } });
    assert.equal(r.isAuthorized, false, 'una variable faltante abriría la consola en vez de cerrarla');
    process.env.CONSOLA_FIRMA = antes;
});

test('sin CONSOLA_FIRMA, un token firmado con la clave vacía no pasa ninguna de las dos llaves', async (t) => {
    const antes = process.env.CONSOLA_FIRMA;
    t.after(() => { process.env.CONSOLA_FIRMA = antes; });
    process.env.CONSOLA_FIRMA = '';

    const crypto = require('node:crypto');
    const cuerpo = Buffer.from(JSON.stringify({ u: 'adrean', exp: 9999999999 }), 'utf8').toString('base64url');
    const forjado = `${cuerpo}.${crypto.createHmac('sha256', '').update(cuerpo).digest('base64url')}`;

    const r = await autorizador.autorizar({ headers: { authorization: `Bearer ${forjado}` } });
    assert.equal(r.isAuthorized, false, 'el autorizador aceptó un token firmado con la clave vacía');

    const ruta = await api.enrutar(pedido('GET', '/consola/tickets', { token: forjado }));
    assert.equal(ruta.statusCode, 401, 'el handler aceptó un token firmado con la clave vacía');
});

test('con usuarios pero sin CONSOLA_FIRMA, el ingreso responde error y no emite token', async (t) => {
    const antes = { usuarios: process.env.CONSOLA_USUARIOS, firma: process.env.CONSOLA_FIRMA };
    t.after(() => { process.env.CONSOLA_USUARIOS = antes.usuarios; process.env.CONSOLA_FIRMA = antes.firma; });
    process.env.CONSOLA_USUARIOS = `adrean:${await credenciales.hashear('la-correcta', 'consola:adrean')}`;
    process.env.CONSOLA_FIRMA = '';

    const r = await api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario: 'adrean', clave: 'la-correcta' } }));
    assert.equal(r.statusCode, 503);
    assert.equal(cuerpoDe(r).success, false);
    assert.equal(cuerpoDe(r).data, undefined, 'entregó algo con la clave correcta y sin secreto de firma');
});

test('el autorizador no cachea su respuesta', () => {
    // El de la aplicación cachea 60 s a cambio de no leer DynamoDB. Este no lee
    // nada: verificar una firma es microsegundos, así que cachear solo alargaría
    // la vida de un token recién vencido.
    const bloque = YML.slice(YML.indexOf('      sesionConsola:'), YML.indexOf('      sesionUsuario:'));
    assert.match(bloque, /resultTtlInSeconds: 0/);
});

/* ─── El rol ─────────────────────────────────────────────────────────────── */

test('la API de la consola alcanza lo justo, y nada mas', () => {
    const rol = YML.slice(YML.indexOf('    RolConsolaApi:'), YML.indexOf('    RolAgregados:'));

    // Lo que SÍ: conteos, tickets (leer y cambiar estado) y la traza.
    assert.match(rol, /Resource: !GetAtt AgregadosTable\.Arn/);
    assert.match(rol, /Resource: !GetAtt SoporteTable\.Arn/);
    assert.match(rol, /Resource: !GetAtt AuditoriaAccesosTable\.Arn/);

    // Lo que NO: borrar tickets (de eso se encarga la retención con su rol) ni las
    // tablas de la aplicación.
    assert.ok(!/DeleteItem/.test(rol), 'la consola puede borrar tickets');
    for (const prohibido of ['PersonasTable', 'DocumentsTable', 'SignaturesTable']) {
        assert.ok(!rol.includes(prohibido), `el rol alcanza ${prohibido}`);
    }

    // S3: hasta el 18 de diciembre de 2026 esta prueba exigía que no hubiera
    // NINGUNA línea de S3. La captura de un ticket obligó a abrir una, y la
    // frontera se corrió a propósito (docs/soporte-tickets.md §5). Se sigue
    // vigilando, pero ahora por lo que la excepción puede y no puede:
    //
    //   - leer, nunca escribir ni borrar;
    //   - solo la carpeta de capturas, y solo en el bucket de TRABAJO. El de
    //     evidencia —contratos, fichas, actas— queda entero fuera, igual que el
    //     resto del de trabajo: logos, plantillas, estampados y fotos de perfil.
    // `s3:[A-Za-z]+` toma las ACCIONES y no los ARN, donde `s3:::` no lleva letra.
    const acciones = rol.match(/s3:[A-Za-z]+/g) || [];
    assert.deepEqual(acciones, ['s3:GetObject'], `el rol tiene más permisos de S3 de los debidos: ${acciones.join(', ')}`);
    assert.match(
        rol,
        /Resource: !Sub 'arn:aws:s3:::\$\{self:custom\.trabajoBucketName\}\/tenants\/\*\/soporte\/\*'/,
        'el permiso de S3 ya no está acotado a la carpeta de capturas del bucket de trabajo',
    );
    assert.ok(!rol.includes('evidenciaBucketName'), 'el rol de la consola alcanza el bucket de evidencia');

    // Sobre la auditoría solo escribe: la consola no lee la traza de nadie.
    const traza = rol.slice(rol.indexOf('AuditoriaAccesosTable') - 200, rol.indexOf('AuditoriaAccesosTable'));
    assert.match(traza, /Action: \[dynamodb:PutItem\]/);
});

/* ─── La corrida que se muestra ──────────────────────────────────────────── */

test('de la tabla se toma la corrida más reciente de cada empresa', () => {
    const r = api._interno.ultimaPorEmpresa([
        { tenantId: 't-1', calculadoEl: '2026-11-27T06:10:00Z', n: 1 },
        { tenantId: 't-1', calculadoEl: '2026-11-29T06:10:00Z', n: 2 },
        { tenantId: 't-2', calculadoEl: '2026-11-20T06:10:00Z', n: 3 },
    ]);
    assert.equal(r.get('t-1').n, 2);
    assert.equal(r.get('t-2').n, 3);
});
