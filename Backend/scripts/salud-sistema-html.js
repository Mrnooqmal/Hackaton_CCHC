// La página del panel de salud. Separada de scripts/salud-sistema.js para que
// cambiar cómo se ve no obligue a tocar cómo se mide.

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ETIQUETA = { bien: 'Bien', aviso: 'Con avisos', mal: 'Con problemas', nose: 'No se pudo medir' };
const TITULO = {
    vigilancia: '¿Alguien se enteraría?',
    alarmas: 'Alarmas',
    version: 'Despliegue',
    api: 'La API responde',
    nocturnos: 'Procesos nocturnos',
    colas: 'Colas',
    metricas: 'Incidencias propias (24 h)',
    lambda: 'Errores de funciones (24 h)',
};

const chip = (e) => `<span class="chip ${e}">${ETIQUETA[e]}</span>`;

function tabla(cabeceras, filas) {
    if (!filas.length) return '<p class="vacio">Nada que mostrar.</p>';
    return `<table><thead><tr>${cabeceras.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table>`;
}

function detalleDe(clave, b) {
    if (clave === 'vigilancia') {
        return (b.destinos || []).length
            ? `<ul class="lista">${b.destinos.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`
            : '';
    }
    if (clave === 'alarmas') {
        return tabla(['Alarma', 'Métrica', 'Estado'], (b.items || []).map((a) => `<tr>
            <td>${esc(a.nombre)}</td><td class="mono">${esc(a.metrica)}</td>
            <td>${chip(a.salud)}<small>${esc(a.estado)}</small></td></tr>`));
    }
    if (clave === 'nocturnos') {
        return tabla(['Proceso', 'Qué hace', 'Última corrida'], (b.items || []).map((n) => `<tr>
            <td class="mono">${esc(n.fn)}${n.critico ? '<small class="aviso">no puede faltar</small>' : ''}</td>
            <td>${esc(n.queHace)}</td>
            <td>${chip(n.salud)}<small>${esc(n.nota)}</small></td></tr>`));
    }
    if (clave === 'colas') {
        return tabla(['Cola', 'Esperando', 'En vuelo'], (b.items || []).map((c) => `<tr>
            <td class="mono">${esc(c.cola)}</td><td class="n">${c.esperando}</td><td class="n">${c.enVuelo}</td></tr>`));
    }
    if (clave === 'metricas') {
        return tabla(['Métrica', `Últimas ${b.horas} h`], (b.items || []).map((m) => `<tr>
            <td class="mono">${esc(m.metrica)}</td>
            <td class="n ${m.total > 0 ? 'resalta' : ''}">${m.total}</td></tr>`));
    }
    if (clave === 'version') {
        return b.estadoStack
            ? `<p class="mono" style="margin:0;color:var(--sec)">${esc(b.estadoStack)}${b.commit ? ` · ${esc(b.commit)}` : ''}</p>`
            : '';
    }
    if (clave === 'lambda') {
        if (!(b.items || []).length) return '';
        return tabla(['Función', 'Errores'], b.items.map((f) => `<tr>
            <td class="mono">${esc(f.funcion)}</td><td class="n resalta">${f.errores}</td></tr>`));
    }
    return '';
}

module.exports = function pagina(informe) {
    const ambientes = informe.ambientes.map((a) => `
    <section class="amb">
      <h2>${esc(a.stage)} ${chip(a.estado)}</h2>
      <div class="bloques">
        ${Object.entries(a.bloques).map(([k, b]) => `
          <article class="bloque ${b.estado}">
            <header><h3>${esc(TITULO[k] || k)}</h3>${chip(b.estado)}</header>
            <p class="det">${esc(b.detalle)}</p>
            ${detalleDe(k, b)}
          </article>`).join('')}
      </div>
    </section>`).join('');

  const certs = informe.certificados;
  return `<!doctype html>
<html lang="es"><meta charset="utf-8"><title>Salud del sistema</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<style>
:root{--bg:#0f1419;--panel:#171d25;--linea:#242c38;--txt:#e6eaf0;--sec:#8b97a8;
--bien:#2f9e68;--aviso:#c99a2e;--mal:#c0504d;--nose:#5c6775}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px;background:var(--bg);color:var(--txt);font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif}
.wrap{max-width:1180px;margin:0 auto}
h1{font-size:20px;margin:0 0 4px}
.sub{color:var(--sec);font-size:13px;margin:0 0 20px}
.chip{display:inline-block;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;vertical-align:middle}
.chip.bien{background:#133a27;color:#6ddc9f}.chip.aviso{background:#3a2f13;color:#e8c968}
.chip.mal{background:#3a1a19;color:#f09a97}.chip.nose{background:#222932;color:#9aa6b5}
.general{background:var(--panel);border:1px solid var(--linea);border-left:4px solid var(--nose);border-radius:8px;padding:14px 18px;margin:0 0 24px}
.general.bien{border-left-color:var(--bien)}.general.aviso{border-left-color:var(--aviso)}
.general.mal{border-left-color:var(--mal)}
.general b{font-size:17px}
.amb{margin:0 0 28px}
.amb h2{font-size:16px;margin:0 0 12px;text-transform:uppercase;letter-spacing:.06em}
.bloques{display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:12px}
.bloque{background:var(--panel);border:1px solid var(--linea);border-left:3px solid var(--nose);border-radius:8px;padding:14px;overflow-x:auto}
.bloque.bien{border-left-color:var(--bien)}.bloque.aviso{border-left-color:var(--aviso)}
.bloque.mal{border-left-color:var(--mal)}
.bloque header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px}
.bloque h3{font-size:13px;margin:0;font-weight:600}
.det{margin:0 0 10px;color:var(--sec);font-size:12.5px}
table{width:100%;border-collapse:collapse;font-size:12px}
th{text-align:left;color:var(--sec);font-weight:600;font-size:10px;text-transform:uppercase;letter-spacing:.04em;padding:0 8px 6px 0}
td{padding:6px 8px 6px 0;border-top:1px solid var(--linea);vertical-align:top}
td.n{text-align:right;font-variant-numeric:tabular-nums}
td.n.resalta{color:#e8c968;font-weight:600}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
small{display:block;color:var(--sec);font-size:10.5px;margin-top:1px}
small.aviso{color:var(--aviso)}
.lista{margin:0;padding-left:18px;font-size:12px;color:var(--sec)}
.vacio{color:var(--sec);font-size:12px;font-style:italic;margin:0}
footer{color:var(--sec);font-size:12px;border-top:1px solid var(--linea);padding-top:14px;margin-top:8px}
footer code{font-size:11px;background:#222932;padding:1px 5px;border-radius:3px}
</style>
<div class="wrap">
<h1>Salud del sistema</h1>
<p class="sub">Generado ${esc(informe.generadoEl)} · solo lectura, no cambia nada</p>

<div class="general ${informe.estado}">
  <b>${ETIQUETA[informe.estado]}</b>
  <p class="det" style="margin:4px 0 0">
    El estado general es el peor de todos los bloques: con un solo problema, el panel no dice «bien».
  </p>
</div>

${ambientes}

<section class="amb">
  <h2>Transversal</h2>
  <div class="bloques">
    <article class="bloque ${certs.estado}">
      <header><h3>Certificados</h3>${chip(certs.estado)}</header>
      <p class="det">${esc(certs.detalle)}</p>
      ${tabla(['Dominio', 'Estado', 'Vence'], (certs.items || []).map((c) => `<tr>
        <td class="mono">${esc((c.nombres || []).join(', '))}${c.enUso ? '' : '<small>sin usar</small>'}</td>
        <td>${chip(c.salud)}<small>${esc(c.estado)}</small></td>
        <td class="n">${c.dias === null ? '—' : `${c.dias} d`}</td></tr>`))}
    </article>
    ${Object.entries(informe.frontend).map(([amb, f]) => `
      <article class="bloque ${f.estado}">
        <header><h3>Frontend ${esc(amb)}</h3>${chip(f.estado)}</header>
        <p class="det">${esc(f.detalle)}</p>
        ${f.url ? `<p class="mono" style="margin:0;color:var(--sec)">${esc(f.url)}</p>` : ''}
      </article>`).join('')}
  </div>
</section>

<footer>
  <p><strong>Cómo leer este panel.</strong> «¿Alguien se enteraría?» va primero a propósito: entre
  el 21 de septiembre y el 20 de noviembre de 2026 las alarmas de este sistema no le avisaban a
  nadie, porque la suscripción nunca se confirmó y SNS la borró a los tres días. Dos meses sin
  vigilancia, con todas las alarmas en <code>OK</code>. Un panel que solo mirara las alarmas habría
  dicho que todo estaba bien.</p>
  <p>Un bloque en <span class="chip nose">No se pudo medir</span> no es un bloque sano: significa
  que la consulta falló y no se sabe. Se distingue de «bien» a propósito.</p>
  <p><code>INSUFFICIENT_DATA</code> en una alarma es normal: vigilan cosas que casi nunca pasan, así
  que la mayor parte del tiempo no hay datos. Lo que sería un problema es que la alarma no exista.</p>
  <p>Se regenera con <code>node scripts/salud-sistema.js</code>. Ver <code>docs/salud-sistema.md</code>.</p>
</footer>
</div></html>`;
};
