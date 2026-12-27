// La infraestructura de la consola de administración: docs/consola-infra.md.
//
// La consola ve los agregados de TODAS las constructoras, así que su sitio tiene
// dos exigencias que el frontend de la aplicación no tiene:
//
//   1. No se indexa. Un buscador que la indexe convierte el nombre del
//      subdominio en público; la autenticación sigue en pie, pero deja de haber
//      ninguna friccion para llegar a la puerta.
//   2. Su rol de publicación no alcanza nada de la aplicación, y el de la
//      aplicación no alcanza nada de la consola. Publicar una cosa no puede dar
//      acceso a la otra.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');

const yml = leer('infra', 'consola.yml');
const script = leer('infra', 'desplegar-infra-consola.sh');
const ymlApp = leer('infra', 'frontend.yml');

/** El bloque de un recurso, desde su nombre hasta el siguiente de igual sangría. */
function recurso(nombre) {
    const inicio = yml.indexOf(`\n  ${nombre}:\n`);
    assert.ok(inicio > 0, `existe el recurso ${nombre}`);
    const resto = yml.slice(inicio + 1);
    const fin = resto.slice(1).search(/\n {2}\w+:\n/);
    return fin < 0 ? resto : resto.slice(0, fin + 1);
}

/* ─── El sitio no se indexa ──────────────────────────────────────────────── */

test('la consola manda X-Robots-Tag noindex en toda respuesta', () => {
    const cabeceras = recurso('CabecerasSeguridad');
    assert.match(cabeceras, /Header: X-Robots-Tag/);
    assert.match(cabeceras, /Value: 'noindex, nofollow, noarchive'/);
    assert.match(cabeceras, /Override: true/);
});

test('el frontend de la aplicacion NO lleva esa cabecera: ahi seria un error', () => {
    // La aplicación sí se busca por su nombre; la consola no.
    assert.ok(!/X-Robots-Tag/.test(ymlApp),
        'si la aplicación empieza a mandar noindex, se cayó por copiar de acá');
});

/* ─── El bucket ──────────────────────────────────────────────────────────── */

test('el bucket de la consola esta cerrado al publico por las cuatro vias', () => {
    const b = recurso('Bucket');
    for (const clave of ['BlockPublicAcls', 'BlockPublicPolicy', 'IgnorePublicAcls', 'RestrictPublicBuckets']) {
        assert.match(b, new RegExp(`${clave}: true`), clave);
    }
    assert.match(b, /ObjectOwnership: BucketOwnerEnforced/, 'sin ACLs');
    assert.match(b, /SSEAlgorithm: AES256/, 'cifrado en reposo');
});

test('borrar el stack no borra el sitio', () => {
    const b = recurso('Bucket');
    assert.match(b, /DeletionPolicy: Retain/);
    assert.match(b, /UpdateReplacePolicy: Retain/);
});

test('solo esta distribucion lee el bucket, y nunca sin TLS', () => {
    const p = recurso('PoliticaBucket');
    assert.match(p, /Principal: \{ Service: cloudfront\.amazonaws\.com \}/);
    assert.match(p, /AWS:SourceArn: !Sub 'arn:aws:cloudfront::\$\{AWS::AccountId\}:distribution\/\$\{Distribucion\}'/,
        'la condición ata la lectura a ESTA distribución, no a cualquiera de la cuenta');
    assert.match(p, /aws:SecureTransport: 'false'/);
    assert.match(p, /Sid: SinTls[\s\S]*?Effect: Deny/);
});

/* ─── La CSP ─────────────────────────────────────────────────────────────── */

function cspPorOmision() {
    const cabeceras = recurso('CabecerasSeguridad');
    const porOmision = /- "(default-src[^"]+)"/.exec(cabeceras);
    assert.ok(porOmision, 'hay una CSP por omisión escrita en la plantilla');
    return porOmision[1];
}
const directiva = (csp, nombre) => (csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${nombre} `)) || '').split(/\s+/).slice(1);

test('la CSP por omision no permite scripts en linea, y los unicos origenes externos son la API y las capturas', () => {
    const csp = cspPorOmision();
    assert.ok(!csp.includes('unsafe-inline'), 'la consola la escribimos nosotros: no necesita inline');
    assert.ok(!csp.includes('unsafe-eval'));
    for (const d of ["default-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'", "script-src 'self'", "style-src 'self'"]) {
        assert.ok(csp.includes(d), `falta ${d}`);
    }
    const externos = [...csp.matchAll(/https?:\/\/\S+/g)].map((m) => m[0].replace(/;$/, '')).sort();
    assert.deepEqual(externos, ['https://api.buildandserve.cl', 'https://buildandserve-trabajo-prod.s3.us-east-1.amazonaws.com']);
});

test('la consola publicada habla con la API de prod, y la API la acepta', async () => {
    const csp = cspPorOmision();
    const sls = leer('Backend', 'serverless.yml');
    const api = `https://${/\n {4}prod: (api\.\S+)\n/.exec(sls.slice(sls.indexOf('  dominioApi:')))[1]}`;
    assert.deepEqual(directiva(csp, 'connect-src'), ["'self'", api]);

    const publicar = leer('infra', 'publicar-consola.sh');
    assert.match(publicar, new RegExp(`\\nAPI_CONSOLA="${api.replace(/\./g, '\\.')}"\\n`), 'la consola se construye contra otra API');
    assert.match(publicar, /VITE_API_CONSOLA="\$API_CONSOLA" npm run build/, 'sin VITE_API_CONSOLA la consola no sabe a qué API pedir');

    const dominio = /DOMINIO="\$\{DOMINIO_CONSOLA:-([^}]+)\}"/.exec(script)[1];
    const cors = /\n {2}corsOriginsApi:\n {4}prod:\n((?: {6}- .+\n)+)/.exec(sls)[1];
    assert.ok(cors.includes(`- https://${dominio}\n`), `el CORS de la API de prod no acepta https://${dominio}`);

    process.env.AWS_ACCESS_KEY_ID ||= 'prueba';
    process.env.AWS_SECRET_ACCESS_KEY ||= 'prueba';
    const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
    const url = await getSignedUrl(new S3Client({ region: 'us-east-1' }),
        new GetObjectCommand({ Bucket: 'buildandserve-trabajo-prod', Key: 'tenants/t/soporte/c.png' }), { expiresIn: 300 });
    assert.ok(directiva(csp, 'img-src').includes(new URL(url).origin), `la CSP bloquearía la captura de un ticket: ${new URL(url).origin}`);
});

/* ─── TLS y dominio ──────────────────────────────────────────────────────── */

test('con dominio propio el TLS minimo es 1.2; sin dominio la distribucion no finge tenerlo', () => {
    const d = recurso('Distribucion');
    assert.match(d, /AcmCertificateArn: !Ref Certificado[\s\S]*?MinimumProtocolVersion: TLSv1\.2_2021/);
    // Sin certificado, CloudFront no permite subir el mínimo: queda TLSv1 y la
    // distribución sirve solo en cloudfront.net. Es el mismo caso de D-14.
    assert.match(d, /CloudFrontDefaultCertificate: true[\s\S]*?MinimumProtocolVersion: TLSv1\b/);
});

test('quien llegue por cloudfront.net termina en el dominio propio', () => {
    // Una sola funcion de borde: CloudFront admite una por tipo de evento, y la
    // puerta y la redireccion pasan las dos en viewer-request. El detalle de la
    // puerta se prueba corriendola, en tests/consola-puerta.test.js.
    const f = recurso('Borde');
    assert.match(f, /statusCode: 301/);
    assert.match(f, /host !== DOMINIO\) return aDominio\(req\)/,
        'en el dominio propio no se redirige, para no entrar en un bucle');
    assert.match(f, /'https:\/\/' \+ DOMINIO \+ req\.uri/);
});

/* ─── Los dos roles de publicación no se tocan ───────────────────────────── */

test('el publicador de la consola no alcanza los buckets de la aplicacion', () => {
    const rol = recurso('RolPublicador');
    assert.match(rol, /RoleName: BuildAndServe-publicador-consola/);
    // Solo su bucket, por el parámetro, y solo su distribución.
    assert.ok(!rol.includes('NombreBucketDev'), 'alcanza el bucket de dev de la aplicación');
    assert.ok(!/buildandserve-frontend/.test(rol), 'alcanza el frontend de la aplicación');
    assert.match(rol, /Resource: !Sub 'arn:aws:s3:::\$\{NombreBucket\}\/\*'/);
    assert.match(rol, /distribution\/\$\{Distribucion\}'/);
});

test('el publicador de la aplicacion no alcanza el bucket de la consola', () => {
    // Están en stacks distintos, así que esto no puede romperse por accidente;
    // se comprueba igual porque es la garantía que justifica el stack aparte.
    assert.ok(!/buildandserve-consola/.test(ymlApp),
        'el stack de la aplicación menciona el bucket de la consola');
});

test('el rol de publicacion exige MFA cuando se le pide, y avisa cuando no', () => {
    const rol = recurso('RolPublicador');
    assert.match(rol, /Condition: !If\s*\n\s*- ExigeMfa\s*\n\s*- Bool: \{ aws:MultiFactorAuthPresent: 'true' \}/);
    // Queda en false porque hoy ningún usuario IAM tiene MFA registrada: con
    // true y sin MFA, nadie podría publicar.
    assert.match(yml, /ExigirMfaPublicador:[\s\S]*?Default: 'false'/);
    assert.match(script, /el rol de publicación NO exige MFA todavía/,
        'el script tiene que decirlo cada vez, no dejarlo pasar en silencio');
});

/* ─── El WAF no aparece de sorpresa en la factura ────────────────────────── */

test('el WAF es un parametro vacio por omision', () => {
    assert.match(yml, /WebAclArn:[\s\S]*?Default: ''/);
    assert.match(recurso('Distribucion'), /WebACLId: !If \[ConWaf, !Ref WebAclArn, !Ref AWS::NoValue\]/);
    // Un Web ACL cuesta ~US$5 al mes y la plataforma entera cuesta US$0,11.
    assert.match(yml, /US\$5 al mes/, 'la plantilla dice lo que cuesta');
});

/* ─── El script ──────────────────────────────────────────────────────────── */

test('la consola se despliega solo desde main', () => {
    assert.match(script, /exigir_rama_del_ambiente "\$RAIZ" "\$SHA" prod/);
});

test('el script rechaza cualquier opcion en vez de desplegar', () => {
    const { spawnSync } = require('child_process');
    for (const opcion of ['--solo-dev', '--dev', 'algo']) {
        const r = spawnSync('bash', [path.join(RAIZ, 'infra', 'desplegar-infra-consola.sh'), 'HEAD', opcion], {
            encoding: 'utf8', env: { PATH: '/usr/bin:/bin' },
        });
        assert.equal(r.status, 1, opcion);
        assert.match(r.stderr, /Opción desconocida/, opcion);
    }
});

test('el script descubre el certificado y no lo escribe a mano', () => {
    assert.match(script, /--certificate-statuses ISSUED/);
    assert.match(script, /grep -qx "\$DOMINIO"/, 'el nombre tiene que coincidir exacto, no por prefijo');
    // Sin certificado no se detiene: la distribución se crea y sirve en
    // cloudfront.net, para que pedir el certificado y aplicar la infra no tengan
    // que coincidir en el tiempo.
    assert.match(script, /AVISO: no hay certificado EMITIDO/);
    assert.ok(!/exit 1/.test(script.slice(script.indexOf('AVISO: no hay certificado EMITIDO'), script.indexOf('Desplegando'))),
        'la falta de certificado no puede abortar el despliegue');
});

test('el script dice que registro hay que crear en Cloudflare, con la nube gris', () => {
    assert.match(script, /nube GRIS/);
    assert.match(script, /CNAME\s+\$\{DOMINIO%%\.\*\}\s+->\s+\$DESTINO/);
});

/* ─── Publicar: los datos reales no entran a una consola sin puerta ──────── */

const publicar = leer('infra', 'publicar-consola.sh');

test('publicar se niega a subir datos si el stack no exige clave', () => {
    // Es la guarda que importa de verdad: un sitio estatico sin puerta entrega
    // /datos/agregados.json a cualquiera que pida ese archivo, sin pasar por
    // ninguna pantalla de la aplicacion.
    assert.match(publicar, /PUERTA="\$\(salida TienePuerta\)"/,
        'no lee del stack si hay puerta');
    assert.match(publicar, /\[ -n "\$DATOS" \] && \[ "\$PUERTA" != "true" \]/,
        'no corta cuando hay datos y no hay puerta');
    const corte = publicar.slice(publicar.indexOf('"$PUERTA" != "true"'));
    assert.match(corte.slice(0, 900), /exit 1/, 'avisa pero no se detiene');
    // Y el stack tiene que exponer esa salida.
    assert.match(yml, /TienePuerta:/);
    assert.match(yml, /Value: !If \[ConAuth, 'true', 'false'\]/);
});

test('los datos salen de una carpeta del disco, no del repositorio', () => {
    // Consola/public/datos/*.json esta en .gitignore y una prueba exige que siga
    // fuera; el script no puede tomarlos de ahi por comodidad.
    assert.match(publicar, /--datos/);
    // Solo las lineas ejecutables: el encabezado SI menciona esa ruta, para
    // explicar que los datos no estan ahi.
    const codigo = publicar.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    assert.ok(!/public\/datos/.test(codigo),
        'el script toma los datos del repositorio en vez de --datos');
    assert.match(codigo, /cp "\$f" "\$DIST\/datos\/"/,
        'los datos se copian al build, no al repositorio');
});

test('publicar comprueba desde afuera que la puerta este cerrada', () => {
    // Desplegar sin error no prueba que la puerta funcione: hay que pedir el
    // archivo sin credenciales y ver un 401.
    assert.match(publicar, /datos\/agregados\.json/);
    assert.match(publicar, /\[ "\$COD" = "401" \]/);
});

test('publicar exige el mismo origen que la infraestructura de la consola', () => {
    assert.match(publicar, /exigir_rama_del_ambiente "\$RAIZ" "\$SHA" prod/);
    assert.match(publicar, /cmp -s "\$0"/, 'no comprueba que el script sea el del commit');
});

test('el despliegue valida los hashes y avisa si la consola queda sin puerta', () => {
    assert.match(script, /\^\[0-9a-fA-F\]\{64\}\$/, 'no valida el formato de los hashes');
    assert.match(script, /SIN PUERTA/, 'no avisa cuando queda sin puerta');
    // El parametro no se queda en describe-stacks.
    const p = yml.slice(yml.indexOf('HashesUsuarios:'), yml.indexOf('Publicadores:'));
    assert.match(p, /NoEcho: true/);
});

/* ─── Publicar: el rol no es opcional ────────────────────────────────────── */

test('el script asume el rol SIEMPRE, no solo cuando hay MFA', () => {
    // La politica del bucket niega la escritura a todo lo que no sea ese rol, y
    // un Deny explicito le gana hasta a un administrador. La version anterior
    // solo lo asumia si encontraba un dispositivo MFA y si no avisaba
    // "publicando con tus credenciales" y seguia: construia, subia y recien ahi
    // fallaba con AccessDenied, despues de un aviso tranquilizador.
    // Solo las lineas ejecutables: el encabezado SI menciona la frase, para
    // explicar por que ese respaldo no podia funcionar.
    const codigo = publicar.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    assert.ok(!/publicando con tus credenciales/.test(codigo),
        'volvió el respaldo que publica sin el rol y falla contra el Deny del bucket');
    assert.match(publicar, /aws sts assume-role/);
    // Sin rol disponible, se detiene antes de construir nada.
    assert.match(publicar, /no expone el rol de publicación/);
});

test('si no puede asumir el rol, falla temprano y dice quién es', () => {
    // El error util no es "AccessDenied" cuatro archivos despues: es "no pudiste
    // asumir el rol, y es el unico que puede escribir", antes de subir nada.
    // Acotado a la rama del fallo: el script tiene otros `exit 1` y mirar
    // "¿hay alguno?" pasaba aunque se quitara justo este.
    const i = publicar.indexOf('único que puede escribir en el bucket');
    assert.ok(i > 0, 'no avisa que el rol es el único que puede escribir');
    const rama = publicar.slice(i, publicar.indexOf('export AWS_ACCESS_KEY_ID', i));
    assert.match(rama, /Quién eres ahora/, 'no dice con qué identidad se intentó');
    assert.match(rama, /exit 1/, 'avisa que no pudo asumir el rol y sigue igual');
    // Y ese bloque va ANTES de la subida, no despues.
    assert.ok(publicar.indexOf('ROL="$(salida RolPublicador)"') < publicar.indexOf('aws s3 sync'),
        'el rol se resuelve después de subir');
});

test('reconoce cuando ya se asumió el rol por fuera', () => {
    // Alguien puede asumirlo a mano antes de llamar al script; pedirlo de nuevo
    // fallaria, porque un rol no siempre puede asumirse a si mismo.
    // Asignada Y consultada: renombrar solo una de las dos deja una variable
    // vacía que el `if` lee como falso, y el script volvería a pedir el rol.
    assert.match(publicar, /^YA_SOY_EL_ROL=false$/m, 'no se inicializa la bandera');
    assert.match(publicar, /if \[ "\$YA_SOY_EL_ROL" = true \]/, 'nadie consulta la bandera');
    assert.match(publicar, /\bYA_SOY_EL_ROL=true\b/, 'nunca se pone en true');
    assert.match(publicar, /ya estás con el rol de publicación/);
});

test('el rol confia en como entra el equipo de verdad: SSO', () => {
    // Con solo los dos usuarios IAM, quien entraba por Identity Center no podia
    // publicar y el bucket se lo negaba sin explicar por que.
    const bloque = yml.slice(yml.indexOf('  Publicadores:'), yml.indexOf('  ExigirMfaPublicador:'));
    assert.match(bloque, /AWSReservedSSO_AWSAdministratorAccess/, 'el rol de SSO no puede publicar');
    assert.match(bloque, /user\/Adrean/);
    assert.match(bloque, /user\/Benjamin/);
});

test('el bucket sigue negando la escritura a cualquier otro', () => {
    // Lo que se amplio es QUIEN puede asumir el rol, no quien puede escribir.
    const pol = recurso('PoliticaBucket');
    assert.match(pol, /Effect: Deny/);
    assert.match(pol, /aws:PrincipalArn/);
    assert.match(pol, /RolPublicador/);
});

