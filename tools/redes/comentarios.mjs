// Comentarios de los posts publicados (data/redes.json) en Instagram y Facebook.
// Uso: node tools/redes/comentarios.mjs leer [slug]     -> muestra comentarios y respuestas en el log (no guarda nada)
//      node tools/redes/comentarios.mjs responder       -> publica las respuestas pendientes de data/respuestas.json
// data/respuestas.json: [{ "red": "ig"|"fb", "id": "<id del comentario>", "texto": "...", "respondido": null }]
// Para quitar una respuesta ya publicada: agregar "borrar": true a su entrada (usa respuestaId).
// Solo se agregan respuestas que el dueño aprobó.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GRAPH = `https://graph.facebook.com/${process.env.META_API_VERSION || 'v24.0'}`;
const leeJSON = (p, d) => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d;

async function graph(ruta, params = {}, metodo = 'GET') {
  const url = new URL(GRAPH + ruta);
  const opt = { method: metodo };
  if (metodo !== 'POST') Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  else opt.body = new URLSearchParams(params);
  const j = await (await fetch(url, opt)).json();
  if (j.error) throw new Error(`Meta respondió: ${j.error.message} (código ${j.error.code})`);
  return j;
}

async function cuentas(token) {
  const { data } = await graph('/me/accounts', { fields: 'id,name,access_token,instagram_business_account{id,username}', access_token: token });
  const pagina = data.find(p => p.id === process.env.META_PAGE_ID) || data.find(p => p.instagram_business_account);
  if (!pagina) throw new Error('El token no ve ninguna página con Instagram ligado.');
  return { pagina, ig: pagina.instagram_business_account };
}

const linea = s => String(s || '').replace(/\s+/g, ' ').trim();

async function leer(soloSlug) {
  if (soloSlug && soloSlug.startsWith('listado')) return listado(Number(soloSlug.split(':')[1]) || 200);
  if (soloSlug && soloSlug.startsWith('likes')) return likes(Number(soloSlug.split(':')[1]) || 50);
  if (soloSlug && soloSlug.startsWith('recientes')) return recientes(Number(soloSlug.split(':')[1]) || 50);
  const token = process.env.META_TOKEN;
  if (!token) throw new Error('Falta META_TOKEN.');
  const { pagina, ig } = await cuentas(token);
  const reg = leeJSON(resolve(RAIZ, 'data/redes.json'), {});
  for (const [slug, r] of Object.entries(reg)) {
    if (soloSlug && slug !== soloSlug) continue;
    console.log(`\n##### ${slug}`);
    if (r.instagram?.id) {
      try {
        const { data } = await graph(`/${r.instagram.id}/comments`, { fields: 'id,text,username,timestamp,replies{id,text,username,timestamp}', limit: 100, access_token: token });
        console.log(`--- Instagram (${data.length} comentarios) ${r.instagram.url}`);
        for (const c of data) {
          console.log(`[ig ${c.id}] @${c.username} (${c.timestamp}): ${linea(c.text)}`);
          for (const x of c.replies?.data || []) console.log(`    -> @${x.username}: ${linea(x.text)}`);
        }
      } catch (e) { console.log('--- Instagram: ERROR', e.message); }
    }
    if (r.facebook?.id) {
      try {
        const { data } = await graph(`/${r.facebook.id}/comments`, { fields: 'id,message,from,created_time,comments{id,message,from}', filter: 'toplevel', limit: 100, access_token: pagina.access_token });
        console.log(`--- Facebook (${data.length} comentarios) ${r.facebook.url}`);
        for (const c of data) {
          console.log(`[fb ${c.id}] ${c.from?.name || '(sin nombre)'} (${c.created_time}): ${linea(c.message)}`);
          for (const x of c.comments?.data || []) console.log(`    -> ${x.from?.name || '(sin nombre)'}: ${linea(x.message)}`);
        }
      } catch (e) { console.log('--- Facebook: ERROR', e.message); }
    }
  }
}

// Últimas N publicaciones de IG y FB: solo comentarios que la cuenta aún no ha contestado.
// Lista las últimas n publicaciones (fecha + primer renglón del texto) de IG y FB, para saber qué autos ya se publicaron.
async function listado(n = 200) {
  const token = process.env.META_TOKEN;
  if (!token) throw new Error('Falta META_TOKEN.');
  const { pagina, ig } = await cuentas(token);
  const todo = async (url, params, campo) => { const out = []; while (out.length < n) { const r = await graph(url, params); out.push(...r.data); if (!r.paging?.cursors?.after || !r.data.length) break; params = { ...params, after: r.paging.cursors.after }; } return out.slice(0, n); };
  const media = await todo(`/${ig.id}/media`, { fields: 'id,caption,permalink,timestamp,media_type', limit: 50, access_token: token });
  console.log(`===== INSTAGRAM: ${media.length}`);
  for (const m of media) console.log(`${m.timestamp.slice(0, 10)} ${m.media_type} ${m.permalink} | ${linea(m.caption).slice(0, 90)}`);
  const posts = await todo(`/${pagina.id}/posts`, { fields: 'id,message,permalink_url,created_time', limit: 50, access_token: pagina.access_token });
  console.log(`\n===== FACEBOOK: ${posts.length}`);
  for (const p of posts) console.log(`${p.created_time.slice(0, 10)} ${p.permalink_url} | ${linea(p.message).slice(0, 90)}`);
}

async function recientes(n = 50) {
  const token = process.env.META_TOKEN;
  if (!token) throw new Error('Falta META_TOKEN.');
  const { pagina, ig } = await cuentas(token);
  const pt = pagina.access_token;
  let pend = 0;
  const media = [];
  let url = `/${ig.id}/media`, params = { fields: 'id,caption,permalink,timestamp,comments_count', limit: 50, access_token: token };
  while (media.length < n) {
    const r = await graph(url, params);
    media.push(...r.data);
    if (!r.paging?.cursors?.after || !r.data.length) break;
    params = { ...params, after: r.paging.cursors.after };
  }
  console.log(`===== INSTAGRAM: ${Math.min(n, media.length)} publicaciones revisadas`);
  for (const m of media.slice(0, n)) {
    if (!m.comments_count) continue;
    const { data } = await graph(`/${m.id}/comments`, { fields: 'id,text,username,timestamp,replies{id,text,username}', limit: 100, access_token: token });
    const sin = data.filter(c => c.username !== ig.username && !(c.replies?.data || []).some(x => x.username === ig.username));
    if (!sin.length) continue;
    console.log(`\n### ${m.timestamp.slice(0, 10)} ${m.permalink} | ${linea(m.caption).slice(0, 70)}`);
    for (const c of sin) { pend++; console.log(`[ig ${c.id}] @${c.username} (${c.timestamp}): ${linea(c.text)}`); for (const x of c.replies?.data || []) console.log(`    -> @${x.username}: ${linea(x.text)}`); }
  }
  const posts = [];
  url = `/${pagina.id}/posts`; params = { fields: 'id,message,permalink_url,created_time', limit: 50, access_token: pt };
  while (posts.length < n) {
    const r = await graph(url, params);
    posts.push(...r.data);
    if (!r.paging?.cursors?.after || !r.data.length) break;
    params = { ...params, after: r.paging.cursors.after };
  }
  console.log(`\n===== FACEBOOK: ${Math.min(n, posts.length)} publicaciones revisadas`);
  for (const p of posts.slice(0, n)) {
    let data = [];
    try { ({ data } = await graph(`/${p.id}/comments`, { fields: 'id,message,from,created_time,comments{id,message,from}', filter: 'toplevel', limit: 100, access_token: pt })); } catch (e) { console.log('ERROR', p.id, e.message); continue; }
    const sin = data.filter(c => c.from?.id !== pagina.id && !(c.comments?.data || []).some(x => x.from?.id === pagina.id));
    if (!sin.length) continue;
    console.log(`\n### ${p.created_time.slice(0, 10)} ${p.permalink_url} | ${linea(p.message).slice(0, 70)}`);
    for (const c of sin) { pend++; console.log(`[fb ${c.id}] ${c.from?.name || '(sin nombre)'} (${c.created_time}): ${linea(c.message)}`); for (const x of c.comments?.data || []) console.log(`    -> ${x.from?.name || '(sin nombre)'}: ${linea(x.message)}`); }
  }
  console.log(`\nTOTAL sin responder: ${pend}`);
}

// Like de la página a los comentarios de otras personas en las últimas n publicaciones de Facebook.
// (Instagram no permite dar like a comentarios por API.)
async function likes(n = 50) {
  const token = process.env.META_TOKEN;
  if (!token) throw new Error('Falta META_TOKEN.');
  const { pagina } = await cuentas(token);
  const pt = pagina.access_token;
  const posts = [];
  let params = { fields: 'id,created_time', limit: 50, access_token: pt };
  while (posts.length < n) {
    const r = await graph(`/${pagina.id}/posts`, params);
    posts.push(...r.data);
    if (!r.paging?.cursors?.after || !r.data.length) break;
    params = { ...params, after: r.paging.cursors.after };
  }
  let dados = 0, ya = 0, fallas = 0, total = 0;
  for (const p of posts.slice(0, n)) {
    let data = [];
    try { ({ data } = await graph(`/${p.id}/comments`, { fields: 'id,from,message,user_likes,comments{id,from,message,user_likes}', filter: 'toplevel', limit: 100, access_token: pt })); } catch (e) { console.log('ERROR', p.id, e.message); continue; }
    const todos = data.flatMap(c => [c, ...(c.comments?.data || [])]).filter(c => c.from?.id !== pagina.id);
    for (const c of todos) {
      total++;
      if (c.user_likes) { ya++; continue; }
      try { await graph(`/${c.id}/likes`, { access_token: pt }, 'POST'); dados++; console.log(`Like ${p.created_time.slice(0, 10)} ${c.from?.name || ''}: ${linea(c.message).slice(0, 60)}`); }
      catch (e) { fallas++; console.log(`ERROR like ${c.id}: ${e.message}`); }
    }
  }
  console.log(`\nFACEBOOK: ${posts.length} publicaciones, ${total} comentarios de otros, ${dados} likes nuevos, ${ya} ya tenían like, ${fallas} errores`);
  if (fallas) process.exitCode = 1;
}

async function responder() {
  const token = process.env.META_TOKEN;
  if (!token) throw new Error('Falta META_TOKEN.');
  const p = resolve(RAIZ, 'data/respuestas.json');
  const lista = leeJSON(p, []);
  const pend = lista.filter(x => !x.respondido);
  const quitar = lista.filter(x => x.borrar && x.respuestaId && !x.borrado);
  if (!pend.length && !quitar.length) { console.log('No hay respuestas pendientes.'); return; }
  const { pagina } = await cuentas(token);
  let fallas = 0;
  // Respuestas ya publicadas que el dueño pidió quitar ("borrar": true): se borran por su respuestaId.
  for (const x of quitar) {
    try {
      await graph(`/${x.respuestaId}`, { access_token: x.red === 'ig' ? token : pagina.access_token }, 'DELETE');
      x.borrado = new Date().toISOString();
      console.log(`Borrada ${x.red} ${x.respuestaId}`);
    } catch (e) { fallas++; console.log(`ERROR al borrar ${x.red} ${x.respuestaId}: ${e.message}`); }
  }
  for (const x of pend) {
    try {
      const r = x.red === 'ig'
        ? await graph(`/${x.id}/replies`, { message: x.texto, access_token: token }, 'POST')
        : await graph(`/${x.id}/comments`, { message: x.texto, access_token: pagina.access_token }, 'POST');
      x.respondido = new Date().toISOString(); x.respuestaId = r.id;
      console.log(`Respondido ${x.red} ${x.id}`);
    } catch (e) { fallas++; console.log(`ERROR ${x.red} ${x.id}: ${e.message}`); }
  }
  writeFileSync(p, JSON.stringify(lista, null, 1) + '\n');
  if (fallas) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [accion, slug] = process.argv.slice(2);
  const run = { leer: () => leer(slug), responder: () => responder() }[accion];
  if (!run) { console.error('Uso: leer [slug] | responder'); process.exit(1); }
  run().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
}
