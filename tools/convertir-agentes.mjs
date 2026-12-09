// Convierte los agentes de la copia publicable de OpenCode al formato comun
// (Claude Code plugin + OpenCode). Reproducible: node tools/convertir-agentes.mjs <origen-agents> <raiz-destino>
// Frontmatter resultante: SOLO name, description (comillas simples), mode.
import fs from 'node:fs';
import path from 'node:path';

const [, , SRC, DEST] = process.argv;
if (!SRC || !DEST) { console.error('uso: node convertir-agentes.mjs <dir-agents-origen> <raiz-destino>'); process.exit(2); }

const NUCLEO_EXACTOS = new Set([
  'direccion', 'comite-desarrollo', 'comite-finanzas', 'comite-general', 'comite-web-tecnico', 'comite-web-ux',
  'comite-web-operaciones', 'comite-web-priorizacion', 'comite-web-datos-seguridad', 'motion-engineer',
  'copywriter-es-es', 'proteccion-datos-es', 'normativa-electrica-rebt', 'cumplimiento-financiero-es',
]);
const esNucleo = (slug) => NUCLEO_EXACTOS.has(slug) || /^jefe-d(0[1-9]|1\d|2[0-5])-/.test(slug);

// ---- reparacion de mojibake (UTF-8 leido como cp1252/latin1) ----
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
const SOSPECHA = /[ÂÃâ][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]/;
let lineasReparadas = 0; const archivosMojibake = new Set();
function repararLinea(l) {
  if (!SOSPECHA.test(l)) return l;
  const bytes = [];
  for (const ch of l) {
    const c = ch.codePointAt(0);
    if (c < 0x80 || (c >= 0xA0 && c <= 0xFF) || (c >= 0x80 && c <= 0x9F && false)) bytes.push(c);
    else if (CP1252[c] !== undefined) bytes.push(CP1252[c]);
    else return l; // caracter legitimo fuera de latin1: no tocar
  }
  let out;
  try { out = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)); } catch { return l; }
  return out;
}

// ---- parser de valor escalar de description ----
function parseDescripcion(raw, ctx) {
  const v = raw.trim();
  if (v.startsWith("'")) {
    if (!v.endsWith("'") || v.length < 2) throw new Error(ctx + ': comilla simple sin cerrar');
    return v.slice(1, -1).replace(/''/g, "'");
  }
  if (v.startsWith('"')) {
    try { return JSON.parse(v); } catch { throw new Error(ctx + ': comilla doble no parseable'); }
  }
  return v; // escalar plano
}
const quote = (s) => "'" + s.replace(/'/g, "''") + "'";

// ---- ajustes de cuerpo (solo nucleo) ----
const TASK_NUEVO = 'herramienta de subagentes (`task` en OpenCode, `Agent` en Claude Code)';
const SIN_CONSEJO = 'El consejo Roast Room no se incluye en esta distribución';
const NOTA_DIRECCION =
  '> **Uso.** En Claude Code se usa con `claude --agent empresa-nucleo:direccion`; en OpenCode con `--agent direccion`. ' +
  'En Claude Code los subagentes pueden no poder lanzar otros subagentes; verifica la profundidad de delegación en tu versión.\n\n';

function sustituir(texto, de, a, ctx, minimo = 1) {
  const partes = texto.split(de);
  if (partes.length - 1 < minimo) throw new Error(`${ctx}: no se encontró «${de.slice(0, 60)}»`);
  return partes.join(a);
}
function sustituirRegex(texto, re, a, ctx) {
  if (!re.test(texto)) throw new Error(`${ctx}: regex sin coincidencias ${re}`);
  return texto.replace(re, a);
}

function ajustarCuerpo(slug, b) {
  const ctx = slug;
  // Comites: skill roast-room no incluido; herramienta de subagentes
  if (/^comite-/.test(slug)) {
    b = b.split('con la herramienta Agent').join('con la ' + TASK_NUEVO);
  }
  if (['comite-desarrollo', 'comite-finanzas', 'comite-general'].includes(slug)) {
    b = sustituir(b, 'Protocolo idéntico al skill `roast-room`',
      'Protocolo de tres rondas del Roast Room (ese skill no se incluye en esta distribución; el protocolo se describe más abajo)', ctx);
  }
  if (slug === 'comite-finanzas') {
    b = sustituirRegex(b, /^- \*\*Consejo de inversores \(asientos\):\*\*.*$/m,
      '- **Consejo de inversores:** opcional y no incluido. ' + SIN_CONSEJO + '.', ctx);
    b = sustituir(b, '(council-buffett o Tax Strategist/Investment Researcher según el caso)',
      '(Tax Strategist o Investment Researcher según el caso)', ctx);
  }
  if (slug === 'comite-general') {
    b = sustituir(b, '## Miembros', '> Si se quisiera convocar al consejo de voces del Roast Room, es opcional y no está incluido en esta distribución.\n\n## Miembros', ctx);
  }
  if (slug === 'direccion') {
    b = sustituir(b, 'herramienta de subagentes (task)', TASK_NUEVO, ctx);
    b = sustituir(b, 'que a su vez puede convocar el consejo Roast Room',
      'que a su vez puede convocar, de forma opcional, un consejo externo (' + SIN_CONSEJO + ')', ctx);
    b = sustituirRegex(b, /^- Consejo Roast Room: .*council-.*$/m, '- Consejo Roast Room: ' + SIN_CONSEJO + '.', ctx);
    b = sustituir(b, 'D18 Consejo Roast Room: council-* vía comite-general',
      'comite-general (' + SIN_CONSEJO + ')', ctx);
    b = sustituir(b, 'D04 Trading: trader |', 'D04 Trading: trader (no incluido) |', ctx);
    b = sustituir(b, '| trader, comite-finanzas |', '| trader (no incluido), comite-finanzas |', ctx);
    b = sustituir(b, 'guardian-bucle (D16)', 'guardian-bucle (D16, no incluido)', ctx);
    b = sustituirRegex(b, /^# Dirección/m, NOTA_DIRECCION + '# Dirección', ctx);
  }
  if (slug === 'jefe-d01-direccion') {
    b = sustituir(b, 'D18 Consejo Roast Room: council-* vía comite-general', 'comite-general (' + SIN_CONSEJO + ')', ctx);
  }
  if (slug === 'jefe-d03-finanzas' || slug === 'jefe-d04-inversiones') {
    b = sustituir(b, 'D04 Trading: trader |', 'D04 Trading: trader (no incluido) |', ctx);
    b = sustituir(b, '| trader, comite-finanzas |', '| trader (no incluido), comite-finanzas |', ctx);
  }
  if (slug === 'jefe-d04-inversiones') {
    b = sustituir(b, '- `trader` (activa)', '- `trader` (no incluido)', ctx);
  }
  if (slug === 'jefe-d16-operaciones') {
    b = sustituir(b, '- `guardian-bucle` (activa)', '- `guardian-bucle` (no incluido)', ctx);
  }
  if (slug === 'jefe-d18-comites') {
    b = sustituirRegex(b, /### Consejo Roast Room \(activa\)\r?\n\r?\n(- `council-[a-z]+` \(activa\)\r?\n?)+/,
      '### Consejo Roast Room\n\n' + SIN_CONSEJO + '.\n', ctx);
    b = sustituir(b, 'D18 Consejo Roast Room: council-* vía comite-general', 'comite-general (' + SIN_CONSEJO + ')', ctx);
  }
  return b;
}

// Agentes cuyo original trae description vacia (obligatoria en Claude Code)
const DESC_FALLBACK = {
  'investment-researcher': 'Investigador de inversiones. Apoya el análisis fundamental y cuantitativo, la due diligence y los informes de investigación, con foco en el rigor y la evaluación del riesgo. Plantilla genérica: la misión concreta se define por encargo.',
};

// ---- proceso ----
const informe = { nucleo: [], catalogo: [], problemas: [], mojibake: [], nombresDistintos: [] };
const nombres = new Map();
const outNucleo = path.join(DEST, 'plugins', 'nucleo', 'agents');
const outCat = path.join(DEST, 'plugins', 'catalogo', 'agents');
fs.mkdirSync(outNucleo, { recursive: true });
fs.mkdirSync(outCat, { recursive: true });

for (const f of fs.readdirSync(SRC).filter((n) => n.endsWith('.md') && n !== '_estructura.md').sort()) {
  const slug = f.slice(0, -3);
  try {
    let t = fs.readFileSync(path.join(SRC, f), 'utf8').replace(/^﻿/, '');
    const antes = t;
    t = t.split('\n').map((l) => { const n = repararLinea(l.replace(/\r$/, '')); const r = n !== l.replace(/\r$/, ''); if (r) { lineasReparadas++; archivosMojibake.add(f); } return l.endsWith('\r') ? n + '\r' : n; }).join('\n');
    const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    if (!m) throw new Error('sin frontmatter');
    let desc = null, nameOrig = null;
    for (const l of m[1].split(/\r?\n/)) {
      const kv = l.match(/^([A-Za-z_-]+):\s?(.*)$/);
      if (!kv) continue;
      if (kv[1] === 'description') desc = parseDescripcion(kv[2], f);
      if (kv[1] === 'name') nameOrig = kv[2].trim().replace(/^['"]|['"]$/g, '');
    }
    if (desc === null || desc === '') desc = DESC_FALLBACK[slug] || null;
    if (!desc) throw new Error('sin description');
    if (nameOrig && nameOrig !== slug) informe.nombresDistintos.push(`${f}: name original «${nameOrig}»`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('slug no valido');
    if (nombres.has(slug)) throw new Error('name duplicado');
    nombres.set(slug, true);
    let cuerpo = t.slice(m[0].length);
    const nucleo = esNucleo(slug);
    if (nucleo) cuerpo = ajustarCuerpo(slug, cuerpo);
    const mode = slug === 'direccion' ? 'primary' : 'subagent';
    const fm = `---\nname: ${slug}\ndescription: ${quote(desc)}\nmode: ${mode}\n---\n`;
    fs.writeFileSync(path.join(nucleo ? outNucleo : outCat, f), fm + cuerpo, { encoding: 'utf8' });
    (nucleo ? informe.nucleo : informe.catalogo).push(slug);
  } catch (e) { informe.problemas.push(`${f}: ${e.message}`); }
}
informe.mojibake = [...archivosMojibake];
console.log(JSON.stringify({
  nucleo: informe.nucleo.length, catalogo: informe.catalogo.length,
  problemas: informe.problemas, nombresDistintosDelArchivo: informe.nombresDistintos.length,
  lineasMojibakeReparadas: lineasReparadas, archivosMojibake: informe.mojibake,
}, null, 1));
