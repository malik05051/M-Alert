/* M-Alert — bandeaux d'alerte « façon NHK » dessinés sur un canvas (partagé par M-alert et
 * M-Alert-sender : image téléchargeable dans le sender, incrustation OBS).
 *
 *   MAlertBanner.drawBanner(canvas, alert)        bandeau : carte à gauche, titre rouge (ou à la
 *                                                 couleur du niveau), texte et lieux sur fond bleu
 *   MAlertBanner.drawTsunamiMap(canvas, alert, on) carte des côtes en alerte tsunami (clignotement :
 *                                                 on = côtes allumées), légende à droite
 *
 * Données : window.MALERT_DEPARTMENTS (contours, [lon, lat]) et window.MALERT_COASTS (côtes par
 * département, [lat, lon]), chargées avant ce fichier.
 */
(function () {
  'use strict';

  const M = window.MAlert;
  const FONT = '"Noto Sans", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

  // Couleurs proches des bandeaux de la NHK.
  const C = {
    frame: '#000',
    sea: '#1f3f8f',
    land: '#9aa1a9',
    landLine: '#6b7280',
    body: '#2f6fd0',
    bodyLine: '#9cc3ff',
    yellow: '#fff200',
    white: '#ffffff',
    red: '#e60012',
    zone: '#f2d500',
  };
  const LEVEL_FILL = { 1: '#5aa0ff', 2: '#f2d500', 3: '#ff8c00', 4: '#e60012', 5: '#e040fb' };
  const LEVEL_TEXT = { 1: '#fff', 2: '#111', 3: '#111', 4: '#fff', 5: '#fff' };
  const TSU_COLORS = { 5: '#d500f9', 4: '#e60012', 2: '#f2d500' };
  const TSU_NAMES = { 5: 'Avertissement majeur', 4: 'Avertissement', 2: 'Avis de tsunami' };
  // Mode daltonien : palette Okabe-Ito et symboles de niveau (les constantes ci-dessous restent la
  // référence du mode normal ; les fonctions choisissent la palette au moment du dessin).
  const cb = () => Boolean(M && M.colorblind && M.colorblind());
  const cue = (lv) => (cb() && Number(lv) > 0 && M.levelGlyph ? `${M.levelGlyph(lv)} ` : '');
  const levelFill = (lv) => (cb() && M.LEVELS && M.LEVELS[lv] ? M.LEVELS[lv].color : LEVEL_FILL[lv]);
  const levelText = (lv) => (cb() && M.LEVELS && M.LEVELS[lv] ? M.LEVELS[lv].text : LEVEL_TEXT[lv]);
  const tsuFill = (lv) => (cb() && M.LEVELS && M.LEVELS[lv] ? M.LEVELS[lv].color : TSU_COLORS[lv]);
  const vigFill = (lv) => (cb() && M.VIGILANCE && M.VIGILANCE[lv] ? M.VIGILANCE[lv].color : VIG_FILL[lv]);

  // « Attention à … dans ces lieux » selon le type d'alerte (phénomènes météo : code M-Alert).
  const WATCH = {
    seisme: 'Attention aux secousses fortes dans ces lieux indiqués :',
    tsunami: 'Attention au tsunami sur les côtes indiquées :',
    missile: 'Abritez-vous immédiatement dans ces lieux indiqués :',
    incendie: 'Attention à l\'incendie dans ces lieux indiqués :',
    1: 'Attention au vent violent dans ces lieux indiqués :',
    2: 'Attention aux pluies et aux inondations dans ces lieux indiqués :',
    3: 'Attention aux orages dans ces lieux indiqués :',
    4: 'Attention aux crues dans ces lieux indiqués :',
    5: 'Attention à la neige et au verglas dans ces lieux indiqués :',
    6: 'Attention à la canicule dans ces lieux indiqués :',
    7: 'Attention au grand froid dans ces lieux indiqués :',
    8: 'Attention aux avalanches dans ces lieux indiqués :',
    9: 'Attention aux vagues et à la submersion sur ces côtes :',
    10: 'Attention à la tornade dans ces lieux indiqués :',
    11: 'Attention à l\'incendie dans ces lieux indiqués :',
    12: 'Attention aux inondations dans ces lieux indiqués :',
    14: 'Attention à la tempête dans ces lieux indiqués :',
    15: 'Attention aux fortes pluies et aux orages dans ces lieux indiqués :',
    16: 'Attention à la forte houle sur ces côtes :',
  };
  const HEADERS = {
    seisme: 'Alerte sismique précoce',
    tsunami: 'Alerte tsunami',
    missile: 'Alerte missile',
  };
  const COASTAL = new Set([9, 16]);

  // --- Données géographiques (vraies coordonnées) ---

  let geoCache = null;
  function geoData() {
    if (geoCache) return geoCache;
    const deps = {};
    for (const f of ((window.MALERT_DEPARTMENTS || {}).features || [])) {
      const g = f.geometry || {};
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      let s = 90; let n = -90; let w = 180; let e = -180;
      for (const p of polys) for (const ring of p) for (const [lo, la] of ring) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
      deps[f.properties.code] = { polys, box: [s, n, w, e], name: f.properties.nom };
    }
    geoCache = { deps, coasts: window.MALERT_COASTS || {} };
    return geoCache;
  }

  const shortName = (code) => {
    const d = geoData().deps[code];
    return d ? d.name : (M ? M.departmentName(code).replace(/ \(\w+\)$/, '') : code);
  };

  /** Projection d'une zone [s, n, w, e] dans un rectangle (x, y, w, h), sans déformation. */
  function projector(box, x, y, w, h) {
    const [s, n, we, e] = box;
    const midLat = (s + n) / 2;
    const k = Math.cos(midLat * Math.PI / 180);
    const spanX = (e - we) * k;
    const spanY = n - s;
    const scale = Math.min(w / spanX, h / spanY);
    const ox = x + (w - spanX * scale) / 2;
    const oy = y + (h - spanY * scale) / 2;
    return (lat, lon) => [ox + (lon - we) * k * scale, oy + (n - lat) * scale];
  }

  /** Zone à montrer : départements concernés (et épicentre), élargie à un minimum lisible. */
  function focusBox(codes, epicenter, minSpanDeg) {
    const { deps } = geoData();
    let s = 90; let n = -90; let w = 180; let e = -180;
    for (const c of codes) {
      const d = deps[c];
      if (!d) continue;
      s = Math.min(s, d.box[0]); n = Math.max(n, d.box[1]); w = Math.min(w, d.box[2]); e = Math.max(e, d.box[3]);
    }
    if (epicenter) { s = Math.min(s, epicenter.lat); n = Math.max(n, epicenter.lat); w = Math.min(w, epicenter.lon); e = Math.max(e, epicenter.lon); }
    if (s > n) { s = 41.3; n = 51.1; w = -5.2; e = 9.6; } // toute la métropole
    const cy = (s + n) / 2; const cx = (w + e) / 2;
    const k = Math.cos(cy * Math.PI / 180);
    let half = Math.max((n - s) / 2, ((e - w) * k) / 2, minSpanDeg / 2) * 1.25;
    half = Math.min(half, 6);
    return [cy - half, cy + half, cx - half / k, cx + half / k];
  }

  function pathPoly(ctx, poly, P) {
    for (const ring of poly) {
      ring.forEach(([lo, la], i) => { const [x, y] = P(la, lo); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.closePath();
    }
  }

  /** Carte de gauche : terre grise, départements concernés colorés, épicentre ✕. */
  function drawMapPanel(ctx, x, y, w, h, alert, added = null, blinkOn = true) {
    const { deps, coasts } = geoData();
    const codes = alert.departments.includes('ALL') ? Object.keys(deps).filter((c) => c !== '988') : alert.departments;
    const quake = alert.category === 'seisme' && alert.epicenter;
    const box = focusBox(codes, quake ? alert.epicenter : null, quake ? 2.2 : 1.6);
    const P = projector(box, x, y, w, h);
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = C.sea; ctx.fillRect(x, y, w, h);
    // Colorié : séisme et tsunami à la couleur de la zone (jaune), sinon couleur du niveau.
    const fillOf = (code) => {
      if (alert.category === 'tsunami') return null;
      if (!codes.includes(code)) return null;
      // Département ajouté : clignote (éteint une fois sur deux).
      if (added && added.has(code) && !blinkOn) return null;
      if (alert.category === 'seisme') return C.zone;
      const rows = (alert.forecastTable && alert.forecastTable.rows) || [];
      const row = rows.find((r) => r.department === code);
      return levelFill(row ? row.level : alert.level) || C.zone;
    };
    const visible = (d) => !(d.box[1] < box[0] || d.box[0] > box[1] || d.box[3] < box[2] || d.box[2] > box[3]);
    for (const [code, d] of Object.entries(deps)) {
      if (!visible(d)) continue;
      const coastal = (alert.category || 'meteo') === 'meteo' && COASTAL.has(Number(alert.phenomenon));
      ctx.beginPath();
      for (const poly of d.polys) pathPoly(ctx, poly, P);
      ctx.fillStyle = (!coastal && fillOf(code)) || C.land;
      ctx.fill('evenodd');
      ctx.strokeStyle = C.landLine; ctx.lineWidth = Math.max(1, w / 400); ctx.stroke();
    }
    // Côtes (tsunami, vagues-submersion, forte houle) : trait épais à la couleur du niveau.
    const coastLevels = {};
    if (alert.category === 'tsunami') {
      for (const r of alert.tsunamiTable || []) coastLevels[r.department] = r.level;
      if (!Object.keys(coastLevels).length) for (const c of codes) coastLevels[c] = alert.level;
    } else if (COASTAL.has(Number(alert.phenomenon))) {
      for (const c of codes) coastLevels[c] = alert.level;
    }
    for (const [code, lv] of Object.entries(coastLevels)) {
      ctx.strokeStyle = alert.category === 'tsunami' ? tsuFill(lv) || tsuFill(2) : levelFill(lv) || C.zone;
      ctx.lineWidth = Math.max(3, w / 70);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const line of coasts[code] || []) {
        ctx.beginPath();
        line.forEach(([la, lo], i) => { const [px, py] = P(la, lo); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.stroke();
      }
    }
    // Mode daltonien : symbole du niveau sur chaque département concerné.
    if (cb() && alert.category !== 'seisme') {
      const vis = codes.filter((c) => c !== '988' && deps[c] && visible(deps[c]));
      if (vis.length && vis.length <= 30) {
        const rows = (alert.forecastTable && alert.forecastTable.rows) || [];
        const tsu = alert.tsunamiTable || [];
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const gs = Math.max(10, Math.round(w / 11));
        ctx.font = `900 ${gs}px ${FONT}`;
        for (const c of vis) {
          const row = rows.find((r) => r.department === c);
          const tr = tsu.find((r) => r.department === c);
          const lv = coastLevels[c] || (row && row.level) || (tr && tr.level) || alert.level;
          if (!lv) continue;
          const [lat, lon] = labelPoint(deps[c]);
          const [gx, gy] = P(lat, lon);
          ctx.lineWidth = Math.max(2, gs / 5); ctx.strokeStyle = 'rgba(0,0,0,0.85)';
          ctx.strokeText(M.levelGlyph(lv), gx, gy);
          ctx.fillStyle = '#fff'; ctx.fillText(M.levelGlyph(lv), gx, gy);
        }
      }
    }
    if (alert.epicenter && (alert.category === 'seisme' || alert.category === 'tsunami')) {
      const [ex, ey] = P(alert.epicenter.lat, alert.epicenter.lon);
      const r = Math.max(6, w / 28); // croix discrète (épicentre)
      ctx.lineCap = 'round';
      for (const [col, lw] of [['#fff', r / 2.2], [C.red, r / 3.4]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r); ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r); ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Titre du bandeau : « Alerte sismique précoce (M-Alert) », « Vent violent (M-Alert) »… */
  // Alerte au style d'un autre type (OBS) : titre et phrase d'avertissement de l'alerte elle-même.
  const ownType = (alert) => (alert && alert.styleOf ? { ...alert, ...alert.styleOf } : alert);
  function headerOf(alert) {
    alert = ownType(alert);
    const cat = alert.category || 'meteo';
    if (HEADERS[cat]) return `${HEADERS[cat]} (M-Alert)`;
    if (cat === 'meteo') {
      const ph = M && M.PHENOMENA[alert.phenomenon];
      return `${ph ? ph.name : 'Alerte météo'} (M-Alert)`;
    }
    const c = M && M.CATEGORIES[cat];
    return `${c ? c.name : 'Alerte'} (M-Alert)`;
  }

  function watchOf(alert) {
    alert = ownType(alert);
    const cat = alert.category || 'meteo';
    if (WATCH[cat]) return WATCH[cat];
    if (cat === 'meteo' && WATCH[alert.phenomenon]) return WATCH[alert.phenomenon];
    return 'Attention dans ces lieux indiqués :';
  }

  /** Lieux à afficher, les plus touchés d'abord (séisme : intensité ; tableau : niveau). */
  function placesOf(alert, added = null) {
    if (alert.departments.includes('ALL')) return ['Toute la France'];
    let codes = [...alert.departments];
    if (added && added.size) {
      // Départements ajoutés à la fin (comme la NHK), chaque groupe dans son ordre habituel.
      const order = placesOf({ ...alert }, null);
      const nameOf = (c) => shortName(c);
      const old = codes.filter((c) => !added.has(c)).map(nameOf);
      const neu = codes.filter((c) => added.has(c)).map(nameOf);
      const rank = (n) => order.indexOf(n);
      return [...old.sort((a, b) => rank(a) - rank(b)), ...neu.sort((a, b) => rank(a) - rank(b))];
    }
    if (alert.category === 'tsunami' && Array.isArray(alert.tsunamiTable) && alert.tsunamiTable.length) {
      codes = [...alert.tsunamiTable].sort((a, b) => b.level - a.level).map((r) => r.department);
    } else if (alert.forecastTable && Array.isArray(alert.forecastTable.rows)) {
      const lv = Object.fromEntries(alert.forecastTable.rows.map((r) => [r.department, r.level]));
      codes.sort((a, b) => (lv[b] || 0) - (lv[a] || 0));
    } else if (alert.category === 'seisme' && alert.epicenter && M) {
      const { deps } = geoData();
      const dist = (c) => { const d = deps[c]; if (!d) return 1e9; const la = (d.box[0] + d.box[1]) / 2; const lo = (d.box[2] + d.box[3]) / 2; return Math.hypot(la - alert.epicenter.lat, (lo - alert.epicenter.lon) * 0.7); };
      codes.sort((a, b) => dist(a) - dist(b));
    }
    return codes.map(shortName);
  }

  /** Texte qui tient dans une largeur : taille réduite jusqu'à min. */
  function fitText(ctx, text, maxW, size, min, weight = '700') {
    let s = size;
    for (; s > min; s -= 1) { ctx.font = `${weight} ${s}px ${FONT}`; if (ctx.measureText(text).width <= maxW) break; }
    ctx.font = `${weight} ${s}px ${FONT}`;
    return s;
  }

  /**
   * Bandeau d'alerte (1280 × 360 par défaut, ou la taille du canvas) : comme le bandeau d'alerte
   * sismique précoce de la NHK (carte, titre rouge, consigne en jaune, lieux en blanc).
   */
  function drawBanner(canvas, alert, { width = 1280, height = 360, added = null, blinkOn = true } = {}) {
    // added : départements ajoutés par une mise à jour (clignotants sur la carte, noms en jaune).
    added = added && added.length ? new Set(added) : null;
    const addedNames = new Set(added ? [...added].map(shortName) : []);
    if (!canvas.width || canvas.dataset.auto !== 'off') { canvas.width = width; canvas.height = height; }
    const W = canvas.width; const H = canvas.height;
    const ctx = canvas.getContext('2d');
    const pad = Math.round(H * 0.012);
    ctx.fillStyle = C.frame; ctx.fillRect(0, 0, W, H);
    // Carte : carré à gauche.
    const mapW = Math.round(H - 2 * pad);
    drawMapPanel(ctx, pad, pad, mapW, H - 2 * pad, alert, added, blinkOn);
    ctx.strokeStyle = '#3b4a6b'; ctx.lineWidth = 1; ctx.strokeRect(pad + 0.5, pad + 0.5, mapW - 1, H - 2 * pad - 1);
    // Titre.
    const x0 = pad * 2 + mapW;
    const rw = W - x0 - pad;
    const headH = Math.round(H * 0.22);
    const cat = alert.category || 'meteo';
    const headFill = cat === 'seisme' ? C.red : cat === 'tsunami' ? (tsuFill(alert.level) || C.red) : (levelFill(alert.level) || C.red);
    const headText = cat === 'seisme' ? '#fff' : cat === 'tsunami' ? (cb() ? levelText(alert.level) : (alert.level === 2 ? '#111' : '#fff')) : (levelText(alert.level) || '#fff');
    ctx.fillStyle = headFill; ctx.fillRect(x0, pad, rw, headH);
    ctx.fillStyle = headText;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const headLabel = (cb() && cat !== 'seisme' ? cue(alert.level) : '') + headerOf(alert);
    fitText(ctx, headLabel, rw - 2 * pad, Math.round(headH * 0.62), 12, '500');
    ctx.fillText(headLabel, x0 + rw / 2, pad + headH / 2 + 1);
    // Corps bleu.
    const by = pad * 2 + headH;
    const bh = H - by - pad;
    ctx.fillStyle = C.body; ctx.fillRect(x0, by, rw, bh);
    ctx.strokeStyle = C.bodyLine; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, by + 0.5, rw - 1, bh - 1);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const inner = Math.round(H * 0.02);
    const watch = watchOf(alert);
    ctx.fillStyle = C.yellow;
    const wSize = fitText(ctx, watch, rw - 2 * inner, Math.round(H * 0.07), 10, '500');
    ctx.fillText(watch, x0 + inner, by + inner * 0.6);
    // Lieux : en blanc, sur plusieurs colonnes, taille ajustée pour tout faire tenir.
    const places = placesOf(alert, added);
    const top = by + inner * 0.6 + wSize * 1.45;
    const areaH = by + bh - inner - top;
    const areaW = rw - 2 * inner;
    let size = Math.round(H * 0.13);
    let layout = null;
    for (; size >= 11; size -= 1) {
      ctx.font = `700 ${size}px ${FONT}`;
      const gap = size * 0.9;
      const lineH = size * 1.25;
      const rowsMax = Math.max(1, Math.floor(areaH / lineH));
      // Remplissage par lignes, de gauche à droite (comme la NHK).
      const lines = [[]];
      let lw = 0;
      for (const p of places) {
        const pw = ctx.measureText(p).width;
        if (lines[lines.length - 1].length && lw + gap + pw > areaW) { lines.push([]); lw = 0; }
        lines[lines.length - 1].push(p);
        lw += (lines[lines.length - 1].length > 1 ? gap : 0) + pw;
      }
      if (lines.length <= rowsMax) { layout = { lines, lineH, gap }; break; }
    }
    if (!layout) {
      // Trop de lieux : les premiers, puis « et N autres ».
      ctx.font = `700 ${size}px ${FONT}`;
      const lineH = size * 1.25; const gap = size * 0.9;
      const rowsMax = Math.max(1, Math.floor(areaH / lineH));
      const lines = [[]]; let lw = 0; let shown = 0;
      for (const p of places) {
        const pw = ctx.measureText(p).width;
        if (lines[lines.length - 1].length && lw + gap + pw > areaW) { if (lines.length === rowsMax) break; lines.push([]); lw = 0; }
        lines[lines.length - 1].push(p); lw += (lines[lines.length - 1].length > 1 ? gap : 0) + pw; shown++;
      }
      if (shown < places.length) lines[lines.length - 1].push(`et ${places.length - shown} autres`);
      layout = { lines, lineH, gap };
    }
    ctx.fillStyle = C.white;
    layout.lines.forEach((line, i) => {
      let x = x0 + inner;
      for (const p of line) {
        ctx.fillStyle = addedNames.has(p) ? C.yellow : C.white;
        ctx.fillText(p, x, top + i * layout.lineH); x += ctx.measureText(p).width + layout.gap;
      }
    });
    return canvas;
  }

  /**
   * Carte des tsunamis (1920 × 1080, fond bleu opaque) : la
   * métropole, la Corse et l'encart de la Nouvelle-Calédonie, côtes colorées par niveau
   * (clignotantes : on = allumées), légende à droite.
   */
  /**
   * Carte des côtes en alerte (tsunami, vagues-submersion). zoom : null (France entière), 'fit'
   * (cadrée sur les côtes en alerte) ou 2 à 4 (zoom centré sur elles).
   */
  /** Niveau de chaque côte en alerte (tableau du tsunami ou des vagues), sinon le niveau de l'alerte. */
  /** Alerte des côtes (tsunami, vagues-submersion, forte houle) : côtes tracées ; sinon départements. */
  function isCoastal(alert) {
    return Boolean(alert) && (alert.category === 'tsunami' || ((alert.category || 'meteo') === 'meteo' && [9, 16].includes(Number(alert.phenomenon))));
  }

  /**
   * Carte de vigilance style journal télévisé (tous les départements colorés, titre VIGILANCE,
   * légende Jaune, Orange, Rouge, Majeure) : vigilance Météo-France d'un phénomène, ou alerte
   * météo de M-Alert (pluie-inondation, vent violent, orages…), même hors vigilance Météo-France.
   */
  function isVigilanceMap(alert) {
    return Boolean(alert) && alert.vigStyle !== 'mini' && (alert.vigOnly || (alert.category || 'meteo') === 'meteo');
  }

  function coastLevelsOf(alert) {
    // Niveaux déjà calculés (alerte complétée par la vigilance Météo-France, ou vigilance seule).
    if (alert && alert.depLevels) return { ...alert.depLevels };
    const surge = Boolean(alert && alert.category !== 'tsunami');
    const levels = {};
    const rows = (alert && (alert.tsunamiTable || (alert.forecastTable && alert.forecastTable.rows))) || [];
    const set = new Set((alert && alert.departments) || []);
    for (const r of rows) if (!surge || set.has(r.department) || set.has('ALL')) levels[r.department] = Math.max(levels[r.department] || 0, r.level);
    if (alert && !Object.keys(levels).length) {
      const list = (alert.departments || []).includes('ALL') ? Object.keys(geoData().deps) : alert.departments || [];
      for (const c of list) levels[c] = alert.level;
    }
    return levels;
  }

  // ---------- Vigilance Météo-France dans les cartes et mini-cartes ----------
  /** Période de vigilance de l'heure t (sinon la première) : { begin, end, departments }. */
  function vigPeriod(vig, t = Date.now()) {
    const periods = (vig && vig.periods) || [];
    return periods.find((x) => Date.parse(x.begin) <= t && t < Date.parse(x.end)) || periods[0] || null;
  }
  /** Départements en vigilance (jaune ou plus) pour un phénomène Météo-France : { code: niveau }. */
  function vigLevelsOf(vig, phenomenon, t = Date.now()) {
    const p = vigPeriod(vig, t);
    const out = {};
    if (!p || !p.departments) return out;
    for (const [code, d] of Object.entries(p.departments)) {
      for (const ph of (d && d.phenomena) || []) {
        if (Number(ph.id) === Number(phenomenon) && ph.level >= 2) out[code] = Math.max(out[code] || 0, Math.min(5, ph.level));
      }
    }
    return out;
  }
  /**
   * Alerte météo complétée par la vigilance Météo-France du même phénomène (ex. alerte vagues-submersion
   * orange en Corse + vigilance jaune de la côte sud-ouest) : chaque département au plus haut des deux.
   */
  function withVigilance(alert, vig) {
    if (!alert || !vig || alert.vigOnly || (alert.category || 'meteo') !== 'meteo' || !alert.phenomenon) return alert;
    const t = Math.max(Date.now(), Date.parse(alert.startsAt || alert.startAt || '') || 0);
    const extra = vigLevelsOf(vig, alert.phenomenon, t);
    if (!Object.keys(extra).length) return alert;
    const levels = coastLevelsOf(alert);
    let added = false;
    for (const [c, l] of Object.entries(extra)) { if (!levels[c] || l > levels[c]) added = true; levels[c] = Math.max(levels[c] || 0, l); }
    return added ? { ...alert, depLevels: levels, withVigilance: true } : alert;
  }
  /**
   * Vigilances Météo-France en cours, une « alerte » par phénomène (cartes et mini-cartes sans alerte
   * M-Alert) : id « vig:<phénomène> », départements à leur couleur.
   */
  function vigAlerts(vig, names = {}) {
    const p = vigPeriod(vig);
    if (!p || !p.departments) return [];
    const by = {};
    for (const [code, d] of Object.entries(p.departments)) {
      for (const ph of (d && d.phenomena) || []) {
        if (!(ph.level >= 2)) continue;
        const g = (by[ph.id] = by[ph.id] || { levels: {} });
        g.levels[code] = Math.max(g.levels[code] || 0, Math.min(5, ph.level));
      }
    }
    return Object.entries(by).map(([id, g]) => {
      const level = Math.max(...Object.values(g.levels));
      return {
        id: `vig:${id}`, vigilance: true, vigOnly: true, category: 'meteo', phenomenon: Number(id), level,
        departments: Object.keys(g.levels).sort(), depLevels: g.levels,
        title: `Vigilance Météo-France — ${names[id] || (M && M.alertKind ? M.alertKind({ category: 'meteo', phenomenon: Number(id) }).name : `phénomène ${id}`)}`,
        createdAt: p.begin, updatedAt: p.begin, expiresAt: p.end,
      };
    }).sort((x, y) => y.level - x.level || x.phenomenon - y.phenomenon);
  }

  /**
   * Vigilance Météo-France d'un phénomène précis (« vig:<phénomène> »), même si aucun département
   * n'est en vigilance (tous verts). style 'vigilance' : carte de vigilance façon journal télévisé ;
   * style 'mini' : carte standard (couleurs des départements, comme avant), en plein écran comme en
   * mini-carte.
   */
  function vigAlert(vig, phenomenon, { style = 'mini', alerts = [], day = 0 } = {}) {
    const id = Number(phenomenon);
    const p = day === 2 ? (vig && vig.outlook) || null : vigPeriod(vig) || ((vig && vig.periods) || [])[day] || null;
    if (!id || !p) return null;
    const st = vigDayLevels(vig, day, alerts, new Set([id]));
    const { levels, depPhenomena, phLevels } = st;
    const list = Object.keys(levels).sort();
    const kind = M && M.alertKind ? M.alertKind({ category: 'meteo', phenomenon: id }).name : `phénomène ${id}`;
    return {
      id: `vig:${id}`, vigilance: true, vigOnly: true, allLevels: true, category: 'meteo', phenomenon: id,
      vigStyle: style === 'vigilance' ? 'vigilance' : 'mini',
      level: list.length ? Math.max(...list.map((c) => levels[c])) : 1,
      departments: list, depLevels: levels, depPhenomena, depPhenLevels: phLevels,
      title: `Vigilance Météo-France — ${kind}`,
      createdAt: p.begin, updatedAt: p.begin, expiresAt: p.end,
    };
  }

  /**
   * Niveaux d'un jour pour la carte de Vigilance (vigilance Météo-France + alertes météo M-Alert
   * actives, les entrées manuelles/corrigées primant sur les alertes, comme sur la carte de gauche).
   * only : Set des phénomènes demandés (sinon tous). Renvoie aussi les phénomènes présents.
   */
  function vigDayLevels(vig, day = 0, alerts = [], only = null) {
    const p = day === 2 ? (vig && vig.outlook) || null : ((vig && vig.periods) || [])[day] || null;
    const dayDate = p && p.date ? p.date
      : p && p.begin ? (M && M.periodDate ? M.periodDate(p, day) : new Date(p.begin).toISOString().slice(0, 10))
        : (M && M.periodDate ? M.periodDate(null, day) : null);
    const levels = {};
    const phLevels = {};
    const depPhenomena = {};
    const present = new Set();
    const manual = new Set();
    const addPhen = (code, id, lv) => {
      levels[code] = Math.max(levels[code] || 0, lv);
      const pl = (phLevels[id] = phLevels[id] || {});
      pl[code] = Math.max(pl[code] || 0, lv);
      const arr = (depPhenomena[code] ||= []);
      if (!arr.includes(id)) arr.push(id);
      present.add(id);
    };
    for (const [code, d] of Object.entries((p && p.departments) || {})) {
      if (d && d.manual) manual.add(code);
      for (const ph of (d && d.phenomena) || []) {
        const id = Number(ph.id);
        const lv = Math.min(5, Number(ph.level) || 0);
        if (lv < 2 || id < 1 || id > 16 || (only && !only.has(id))) continue;
        addPhen(code, id, lv);
      }
    }
    for (const a of alerts || []) {
      if (!a || a.pending || a.test || a.cancelledAt) continue;
      if (M && M.isActive && !M.isActive(a)) continue;
      if ((a.category || 'meteo') !== 'meteo') continue;
      const id = Number(a.phenomenon);
      if (id < 1 || id > 16 || (only && !only.has(id))) continue;
      const rows = a.forecastTable && Array.isArray(a.forecastTable.rows) ? a.forecastTable.rows : null;
      const add = (code, lv) => {
        if (!code || manual.has(code)) return;
        lv = Math.min(5, Number(lv) || 0);
        if (lv < 2) return;
        addPhen(code, id, lv);
      };
      if (rows) {
        const deps = (a.departments || []).includes('ALL') ? null : new Set(a.departments || []);
        for (const r of rows) {
          if (!r || (deps && !deps.has(r.department))) continue;
          const from = (r.from || '').slice(0, 10);
          const to = (r.to || r.from || '').slice(0, 10);
          if (from && dayDate && (dayDate < from || dayDate > to)) continue;
          add(r.department, r.level);
        }
        continue;
      }
      if (Number(a.level) < 2) continue;
      const codes = (a.departments || []).includes('ALL')
        ? Object.keys((p && p.departments) || geoData().deps)
        : a.departments || [];
      for (const c of codes) add(c, a.level);
    }
    return { period: p, dayDate, levels, phLevels, depPhenomena, present };
  }

  /** Phénomènes présents (vigilance + alertes actives) d'un jour pour la carte de Vigilance. */
  function vigMapPhenomena(vig, day = 0, alerts = []) {
    const st = vigDayLevels(vig, day, alerts);
    return [...st.present].filter((id) => id >= 1 && id <= 16).sort((a, b) => a - b);
  }

  /**
   * Carte de vigilance de plusieurs phénomènes, pour un jour donné (0 : aujourd'hui, 1 : demain,
   * 2 : après-demain, prévu par M-Alert). Niveaux des départements fusionnés (vigilance + alertes
   * M-Alert actives, le plus haut l'emporte ; les entrées manuelles priment sur les alertes météo).
   * opts.comment : note sous la légende ; opts.alerts : alertes actives ; le bandeau d'infos est
   * passé au dessin (infoLines).
   */
  function vigMapAlert(vig, phenomena, day = 0, opts = {}) {
    const ids = (Array.isArray(phenomena) ? phenomena : [phenomena]).map(Number).filter((id) => id >= 1 && id <= 16);
    if (!ids.length) return null;
    const p = day === 2 ? (vig && vig.outlook) || null : ((vig && vig.periods) || [])[day] || null;
    // Jour pas encore prévu (après-demain sans prévision, par exemple) : carte quand même, tous les
    // départements verts, pour garder le jour choisi, le commentaire et le bandeau d'infos.
    if (!p && !vig) return null;
    const periodBegin = p ? p.begin : (vig.updatedAt || new Date().toISOString());
    const periodEnd = p ? p.end : periodBegin;
    const st = vigDayLevels(vig, day, opts.alerts || [], new Set(ids));
    const { levels, depPhenomena, phLevels } = st;
    const list = Object.keys(levels).sort();
    const kind = ids.map((id) => (M && M.alertKind ? M.alertKind({ category: 'meteo', phenomenon: id }).name : `phénomène ${id}`));
    return {
      id: `vig:${ids.join(',')}`, vigilance: true, vigOnly: true, allLevels: true, category: 'meteo',
      phenomenon: ids[0], phenomena: ids, day, outlook: day === 2,
      level: list.length ? Math.max(...list.map((c) => levels[c])) : 1,
      departments: list, depLevels: levels, depPhenomena, depPhenLevels: phLevels,
      title: `Vigilance ${day === 2 ? 'M-Alert' : 'Météo-France'} — ${kind.join(', ')}`,
      comment: opts.comment || null,
      createdAt: periodBegin, updatedAt: periodBegin, expiresAt: periodEnd, begin: periodBegin, end: periodEnd,
    };
  }
  /**
   * Cadre de la carte de vigilance d'un phénomène (carte, mini-carte et aperçu du sender) : la carte
   * occupe la place à gauche du panneau de titre et de légende.
   */
  function vigMapRect(W, H) {
    const panelW = Math.round(W * 0.235);
    return { panelW, x: 0, y: H * 0.035, w: W - panelW - W * 0.045, h: H * 0.93 };
  }

  /** Zone visible de la carte de vigilance selon la vue du sender (même cadrage que la carte dessinée). */
  function vigFrameBox(alert, { width = 1920, height = 1080, zoom = null, view = null } = {}) {
    const r = vigMapRect(width, height);
    if (view && Number.isFinite(view.lat) && Number.isFinite(view.lon) && view.span > 0) {
      const k = Math.cos((view.lat * Math.PI) / 180);
      const hlo = (view.span * (r.w / r.h)) / k;
      return { box: [view.lat - view.span, view.lat + view.span, view.lon - hlo, view.lon + hlo], rect: r, levels: coastLevelsOf(alert) };
    }
    const f = coastFrame(alert, { width, height, zoom });
    return { box: f.box, rect: r, levels: f.levels };
  }

  /**
   * Cadre de la carte des côtes : vue choisie dans M-Alert-sender ({ lat, lon, span }, carte déplacée
   * ou zoomée), zoom ('fit' : côtes en alerte ; 2 à 4 : centré sur elles), sinon la France entière.
   */
  function coastFrame(alert, { width = 1920, height = 1080, zoom = null, view = null } = {}) {
    const W = width; const H = height;
    const legendW = Math.round(W * 0.2);
    const { coasts } = geoData();
    const levels = coastLevelsOf(alert);
    const inset = { x: W * 0.02, y: H * 0.68, w: W * 0.2, h: H * 0.28 };
    const mapH = H * 0.92;
    const fullW = W - legendW - W * 0.03;
    if (view && Number.isFinite(view.lat) && Number.isFinite(view.lon) && view.span > 0) {
      const k = Math.cos((view.lat * Math.PI) / 180);
      const hlo = (view.span * (fullW / mapH)) / k;
      return { box: [view.lat - view.span, view.lat + view.span, view.lon - hlo, view.lon + hlo], zoomed: true, mapX: 0, legendW, inset, levels };
    }
    let box = [41.2, 51.2, -5.4, 9.8];
    // Alerte non côtière (toutes les alertes en mini-carte) et vigilance par phénomène : départements entiers.
    const byDeps = !isCoastal(alert) || Boolean(alert && alert.vigOnly);
    const { deps } = geoData();
    const zoomed = Boolean(zoom) && Object.keys(levels).some((c) => c !== '988' && (byDeps ? deps[c] : (coasts[c] || []).length));
    if (zoomed) {
      let s = 90; let n = -90; let we = 180; let e = -180;
      for (const c of Object.keys(levels)) {
        if (c === '988') continue;
        if (byDeps) {
          const b = deps[c] && deps[c].box;
          if (b) { s = Math.min(s, b[0]); n = Math.max(n, b[1]); we = Math.min(we, b[2]); e = Math.max(e, b[3]); }
          continue;
        }
        for (const line of coasts[c] || []) for (const [la, lo] of line) { s = Math.min(s, la); n = Math.max(n, la); we = Math.min(we, lo); e = Math.max(e, lo); }
      }
      const cla = (s + n) / 2; const clo = (we + e) / 2;
      if (zoom === 'fit') {
        const pad = Math.max(0.5, (n - s) * 0.15);
        box = [s - pad, n + pad, we - pad * 1.4, e + pad * 1.4];
      } else {
        const f = Math.max(1, Math.min(4, Number(zoom) || 1));
        const hla = 5 / f; const hlo = 7.6 / f;
        box = [cla - hla, cla + hla, clo - hlo, clo + hlo];
      }
    }
    return { box, zoomed, mapX: zoomed ? 0 : inset.x + inset.w - W * 0.025, legendW, inset, levels };
  }

  /** Vue { lat, lon, span } de la carte des côtes telle qu'elle est dessinée (point de départ d'un glissement). */
  function coastView(alert, opts = {}) {
    const W = opts.width || 1920; const H = opts.height || 1080;
    const f = coastFrame(alert, opts);
    const [s, n, we, e] = f.box;
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const r = alert && isVigilanceMap(alert) ? vigMapRect(W, H) : { w: W - f.legendW - f.mapX - W * 0.03, h: H * 0.92 };
    const scale = Math.min(r.w / ((e - we) * k), r.h / (n - s));
    return { lat: (s + n) / 2, lon: (we + e) / 2, span: r.h / scale / 2 };
  }

  // ---------- Rapport de vigilance M-Alert (PDF, une page par jour, comme le bulletin de Météo-France) ----------

  const VIG_FILL = { 0: '#d9dde3', 1: '#31aa35', 2: '#fff200', 3: '#ff9300', 4: '#e0141e', 5: '#fe05fd' };
  const VIG_WORD = { 1: 'Vert', 2: 'Jaune', 3: 'Orange', 4: 'Rouge', 5: 'Majeure' };
  // Petites cartes : phénomène, nom, côtier (côtes seulement) ou montagne (départements concernés seulement).
  const REPORT_PHEN = [
    { id: 3, name: 'Orages' }, { id: 2, name: 'Pluie-inondation' }, { id: 4, name: 'Crues', rivers: true },
    { id: 1, name: 'Vent violent' }, { id: 9, name: 'Vagues-submersion', coast: true }, { id: 6, name: 'Canicule' },
    { id: 5, name: 'Neige-verglas' }, { id: 8, name: 'Avalanches', mountain: true }, { id: 7, name: 'Grand froid' },
  ];
  const MOUNTAIN = new Set(['01', '04', '05', '06', '09', '2A', '2B', '31', '38', '64', '65', '66', '73', '74']);
  const METRO_BOX = [41.3, 51.15, -5.3, 9.65];

  /**
   * Niveaux d'une journée : { dep: { code: niveau }, ph: { id: { code: niveau } }, slots: { id: [{ begin, end, level }] } }
   * d'après la vigilance Météo-France de la période et les alertes M-Alert en cours ce jour-là
   * (la plus forte l'emporte, comme sur la carte de M-Alert).
   */
  function reportLevels(period, alerts, dayStart, dayEnd) {
    const dep = {}; const ph = {}; const slots = {}; const cat = {};
    const up = (o, k, v) => { if (v > (o[k] || 0)) o[k] = v; };
    const manual = new Set();
    for (const [code, d] of Object.entries((period && period.departments) || {})) {
      if (d && d.manual) manual.add(code);
      up(dep, code, d.level || 1);
      for (const x of d.phenomena || []) {
        up((ph[x.id] = ph[x.id] || {}), code, x.level);
        for (const sl of x.slots || []) (slots[x.id] = slots[x.id] || []).push(sl);
        if (!(x.slots || []).length && x.level >= 2) (slots[x.id] = slots[x.id] || []).push({ begin: period.begin, end: period.end, level: x.level });
      }
    }
    for (const a of alerts || []) {
      const from = Date.parse(a.createdAt); const to = Date.parse(a.expiresAt);
      if (!(from < dayEnd && (a.noEnd || to > dayStart)) || a.level < 2) continue;
      const meteo = (a.category || 'meteo') === 'meteo';
      const codes = (a.departments || []).includes('ALL') ? Object.keys(geoData().deps) : a.departments || [];
      const rows = a.forecastTable && Array.isArray(a.forecastTable.rows) ? a.forecastTable.rows : null;
      let used = false;
      for (const c of codes) {
        // Entrée manuelle/corrigée : elle prime sur les alertes météo M-Alert (mais pas sur les
        // autres alertes : séisme, missile…).
        if (meteo && manual.has(c)) continue;
        const r = rows && rows.find((x) => x.department === c);
        const lv = r ? r.level : a.level;
        if (lv < 2) continue;
        used = true;
        up(dep, c, lv);
        if (meteo) up((ph[a.phenomenon] = ph[a.phenomenon] || {}), c, lv);
        else up((cat[a.category] = cat[a.category] || {}), c, lv);
      }
      if (used && meteo) (slots[a.phenomenon] = slots[a.phenomenon] || []).push({ begin: new Date(Math.max(from, dayStart)).toISOString(), end: new Date(a.noEnd ? dayEnd : Math.min(to, dayEnd)).toISOString(), level: a.level });
    }
    return { dep, ph, slots, cat };
  }

  /**
   * Tracé côtier coloré, détaché des départements par un double liseré (sombre puis clair) pour
   * rester lisible même sur un département de la même couleur. items : { lines, color }.
   */
  function strokeCoasts(ctx, items, P, width) {
    const list = items.filter((it) => it.color && it.lines && it.lines.length);
    if (!list.length) return;
    const strokeAll = (col, lw) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const { lines } of list) for (const l of lines) {
        ctx.beginPath();
        l.forEach(([la, lo], i) => { const [px, py] = P(la, lo); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.stroke();
      }
    };
    strokeAll('rgba(0,0,0,0.92)', width + Math.max(1.2, width * 0.9));
    strokeAll('rgba(255,255,255,0.96)', width + Math.max(0.6, width * 0.45));
    for (const { lines, color } of list) {
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const l of lines) {
        ctx.beginPath();
        l.forEach(([la, lo], i) => { const [px, py] = P(la, lo); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.stroke();
      }
    }
  }

  /** Nouvelle-Calédonie seule (filtre « Nouvelle-Calédonie ») : île colorée et limites des communes. */
  function drawNC(ctx, x, y, w, h, colorOf, { line = 1, coastColor = null } = {}) {
    const { deps, coasts } = geoData();
    const d = deps['988'];
    if (!d) return null;
    const P = projector([-22.9, -19.5, 163.4, 168.3], x, y, w, h);
    ctx.beginPath(); for (const poly of d.polys) pathPoly(ctx, poly, P);
    ctx.fillStyle = colorOf('988'); ctx.fill('evenodd');
    const ncC = window.MALERT_NC_COMMUNES && window.MALERT_NC_COMMUNES.features;
    if (ncC && line > 0) {
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = line * 0.5;
      for (const f of ncC) for (const poly of f.geometry.coordinates) { ctx.beginPath(); poly[0].forEach(([lo, la], i) => { const [px, py] = P(la, lo); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }); ctx.closePath(); ctx.stroke(); }
    }
    if (line > 0) { ctx.beginPath(); for (const poly of d.polys) pathPoly(ctx, poly, P); ctx.strokeStyle = '#111'; ctx.lineWidth = line; ctx.stroke(); }
    const col = coastColor ? coastColor('988') : null;
    if (col) strokeCoasts(ctx, [{ lines: coasts['988'] || [], color: col }], P, line * 4);
    return P;
  }

  function drawFrance(ctx, x, y, w, h, colorOf, { line = 1, coastColor = null, rivers = null, zone = 'all' } = {}) {
    if (zone === 'nc') return drawNC(ctx, x, y, w, h, colorOf, { line, coastColor });
    const { deps, coasts } = geoData();
    const P = projector(METRO_BOX, x, y, w, h);
    // PDF vectoriel : points des petites cartes trop proches pour se voir sautés (fichier plus léger).
    const simp = 'simplify' in ctx ? ctx.simplify : null;
    if (simp !== null) ctx.simplify = line < 0.6 ? 1.1 : 0.35;
    for (const [code, d] of Object.entries(deps)) {
      if (code === '988') continue;
      ctx.beginPath();
      for (const poly of d.polys) pathPoly(ctx, poly, P);
      ctx.fillStyle = colorOf(code); ctx.fill('evenodd');
      if (line > 0) { ctx.strokeStyle = '#111'; ctx.lineWidth = line; ctx.stroke(); }
    }
    if (coastColor) {
      const items = [];
      for (const [code, lines] of Object.entries(coasts)) {
        const col = coastColor(code);
        if (col) items.push({ lines, color: col });
      }
      strokeCoasts(ctx, items, P, line * 4);
    }
    if (rivers) {
      for (const sec of rivers.slice().sort((p, q) => p.level - q.level)) {
        ctx.strokeStyle = sec.level >= 2 ? vigFill(sec.level) : (cb() ? 'rgba(0,158,115,.85)' : 'rgba(49,170,53,.85)'); ctx.lineWidth = sec.level >= 2 ? Math.max(line * 3, 1.8) : Math.max(line * 0.8, 0.5);
        for (const l of sec.lines || []) { ctx.beginPath(); l.forEach(([lo, la], i) => { const [px, py] = P(la, lo); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }); ctx.stroke(); }
      }
    }
    if (simp !== null) ctx.simplify = simp;
    return P;
  }

  /**
   * Une page du rapport (paysage, 2000 × 1414) : titre et date d'émission, grande carte (vigilance
   * Météo-France + alertes M-Alert), chronologie des phénomènes en vigilance, 9 petites cartes par
   * phénomène. opts : { period, alerts, dayLabel, dayStart, dayEnd, issued, rivers, outlook }.
   */
  /** Logo de M-Alert (icône : fond sombre arrondi, triangle rouge, « M » blanc), en (x, y), côté size. */
  function drawLogo(ctx, x, y, size) {
    const k = size / 512;
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(0, 0, 512, 512, 112); else ctx.rect(0, 0, 512, 512);
    ctx.fillStyle = '#0b1220'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(256, 70); ctx.lineTo(462, 430); ctx.lineTo(50, 430); ctx.closePath();
    ctx.fillStyle = '#e0141e'; ctx.fill(); ctx.strokeStyle = '#0b1220'; ctx.lineWidth = 10; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(150, 390); ctx.lineTo(150, 230); ctx.lineTo(256, 322); ctx.lineTo(362, 230); ctx.lineTo(362, 390);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 44; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.restore();
  }

  /**
   * Pictogramme d'un phénomène au trait noir (pas d'émoji), dans une pastille de rayon r centrée en
   * (x, y) : orages, pluie-inondation, crues, vent, vagues-submersion, canicule, neige-verglas,
   * avalanches, grand froid.
   */
  function drawPicto(ctx, id, x, y, r) {
    const u = r / 16;
    ctx.save(); ctx.translate(x, y); ctx.scale(u, u);
    ctx.strokeStyle = '#000'; ctx.fillStyle = '#000'; ctx.lineWidth = 1.3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const line = (pts) => { ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.stroke(); };
    const cloud = (dy) => { ctx.beginPath(); ctx.arc(-5, dy - 1, 3, Math.PI * 0.6, Math.PI * 1.5); ctx.arc(0, dy - 3, 4, Math.PI * 1.1, Math.PI * 1.9); ctx.arc(5, dy - 1, 3, Math.PI * 1.5, Math.PI * 0.4); ctx.closePath(); ctx.stroke(); };
    // Vague centrée : n ondulations de 4 unités, de -2n à +2n.
    const wave = (dy, w = 8, dx = 0) => { const n = Math.max(1, Math.round(w / 2)); const x0 = dx - 2 * n; ctx.beginPath(); ctx.moveTo(x0, dy); for (let k = 0; k < n; k++) ctx.quadraticCurveTo(x0 + k * 4 + 2, dy - 2.4, x0 + k * 4 + 4, dy); ctx.stroke(); };
    const thermo = (fill) => {
      ctx.beginPath(); ctx.moveTo(-1.6, 3); ctx.lineTo(-1.6, -8); ctx.arc(0, -8, 1.6, Math.PI, 0); ctx.lineTo(1.6, 3); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 6, 3.2, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 6, 2, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(-0.6, fill, 1.2, 6 - fill);
    };
    const flake = (cx0, cy0, rr) => { for (let k = 0; k < 3; k++) { const t = (k * Math.PI) / 3; line([[cx0 - Math.cos(t) * rr, cy0 - Math.sin(t) * rr], [cx0 + Math.cos(t) * rr, cy0 + Math.sin(t) * rr]]); } };
    switch (id) {
      case 3: // orages : éclair
      case 15: // fortes pluies-orages
        ctx.beginPath(); ctx.moveTo(2, -10); ctx.lineTo(-4, 1); ctx.lineTo(0.5, 1); ctx.lineTo(-2, 10); ctx.lineTo(5, -2); ctx.lineTo(0.5, -2); ctx.closePath(); ctx.fill();
        break;
      case 2: // pluie-inondation : nuage, gouttes, eau
      case 12: // inondation
        // Nuage et gouttes en haut, eau en bas, bien séparés.
        // Gouttes et rivière centrées sous le nuage (de -8 à +8).
        cloud(-5); line([[-3.5, 0.5], [-4.5, 3]]); line([[0.5, 0.5], [-0.5, 3]]); line([[4.5, 0.5], [3.5, 3]]); wave(9.5, 8);
        break;
      case 4: // crues : vagues superposées
        wave(-4); wave(0); wave(4);
        break;
      case 1: // vent violent : lignes et volutes
      case 14: // tempête
        ctx.beginPath(); ctx.moveTo(-9, -3); ctx.lineTo(4, -3); ctx.arc(4, -6, 3, Math.PI / 2, -Math.PI * 0.9, true); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-9, 1); ctx.lineTo(7, 1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-9, 5); ctx.lineTo(2, 5); ctx.arc(2, 8, 3, -Math.PI / 2, Math.PI * 0.9); ctx.stroke();
        break;
      case 9: // vagues-submersion : vague qui déferle sur une digue
      case 16: // forte houle
        ctx.beginPath(); ctx.moveTo(-10, 6); ctx.quadraticCurveTo(-6, -8, 2, -6); ctx.quadraticCurveTo(-3, -3, 0, 1); ctx.quadraticCurveTo(4, -2, 6, 3); ctx.stroke();
        ctx.fillRect(5, 1, 5, 7); line([[-10, 8], [10, 8]]);
        break;
      case 6: // canicule : thermomètre plein
        thermo(-7);
        break;
      case 7: // grand froid : thermomètre bas et flocon
        ctx.save(); ctx.translate(-3, 0); thermo(3); ctx.restore(); flake(6, -5, 3.5);
        break;
      case 5: // neige-verglas : flocon et sol glissant
        flake(0, -2, 7); line([[-8, 9], [8, 9]]);
        break;
      case 8: // avalanches : montagne et coulée
        line([[-10, 8], [-2, -7], [3, 1], [6, -3], [10, 8], [-10, 8]]);
        ctx.beginPath(); ctx.arc(1, 4, 2, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(-3, 6, 1.4, 0, Math.PI * 2); ctx.fill();
        break;
      case 10: // tornade : entonnoir
        line([[-9, -8], [9, -8], [6, -4], [-6, -4], [-3, 0], [5, 0], [2, 4], [-2, 4], [0, 9]]);
        break;
      default:
        ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // Petite couronne de Paris (encart agrandi, comme sur la carte de Météo-France).
  const IDF = ['75', '92', '93', '94'];
  const IDF_BOX = [48.72, 48.96, 2.14, 2.62];

  /**
   * Une page du rapport, même mise en page que le bulletin de vigilance de Météo-France (paysage,
   * 2000 × 1414) : titre et date d'émission, grande carte (vigilance Météo-France + alertes M-Alert)
   * avec l'encart de la petite couronne, chronologie des phénomènes, 9 petites cartes par phénomène.
   * opts : { period, alerts, dayLabel, dayTitle, dayStart, dayEnd, issued, rivers, outlook }.
   */
  function drawVigReport(canvas, o) {
    const W = 2000; const H = 1414; const K = W / 1300; // dessin en unités de 1300 × 919
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(K, 0, 0, K, 0, 0);
    const L = reportLevels(o.period, o.alerts, o.dayStart, o.dayEnd);
    // Filtres de la carte (comme dans M-Alert) : phénomène (« ph:3 ») ou type d'alerte (« cat:seisme »),
    // zone (« all » : France entière, « nc » : Nouvelle-Calédonie seule).
    const fl = o.filter || {};
    const zone = fl.zone === 'nc' ? 'nc' : 'all';
    const fPh = /^ph:(\d+)$/.exec(fl.phen || ''); const fCat = /^cat:(\w+)$/.exec(fl.phen || '');
    const big = fPh ? L.ph[fPh[1]] || {} : fCat ? L.cat[fCat[1]] || {} : L.dep;
    const txt = (t, x, y, size, weight = 400, color = '#000', align = 'left', max) => { ctx.font = `${weight} ${size}px Arial, "Helvetica Neue", Helvetica, sans-serif`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; if (max) ctx.fillText(t, x, y, max); else ctx.fillText(t, x, y); };
    const BLUE = '#2a5885';
    const crueLv = Math.max(1, ...((o.rivers || []).map((x) => x.level || 1)));
    const month = new Date(o.dayStart + 3 * 3600000).getMonth() + 1;
    const topOf = (id) => Math.max(1, ...Object.values(L.ph[id] || {}));
    const offSeason = { 6: !(month >= 6 && month <= 9) && topOf(6) < 2, 7: !(month >= 11 || month <= 3) && topOf(7) < 2 };
    // En-tête : logo M-Alert et « Vigilance ».
    drawLogo(ctx, 72, 32, 98);
    txt('M-Alert', 186, 84, 30, 700, '#0b1220');
    txt('Vigilance', 186, 118, 26, 400, BLUE);
    txt('Vigilance météorologique et crues', 80, 170, 24, 700);
    txt(`Émise le ${o.issued}`, 80, 196, 18);
    txt(o.dayTitle || o.dayLabel, 80, 240, 20, 700, BLUE);
    if (fl.label || zone === 'nc') txt(`Filtre : ${[fl.label, zone === 'nc' ? 'Nouvelle-Calédonie' : ''].filter(Boolean).join(' · ')}`, 80, 216, 14, 700, '#555', 'left', 560);
    // Grande carte, encart de la petite couronne au-dessus. Vagues-submersion (et forte houle en
    // Nouvelle-Calédonie) : tracé le long des côtes, à la couleur du niveau, comme sur la petite carte.
    const dep = (c) => vigFill(big[c] || 1);
    const coastIds = fPh ? [Number(fPh[1])].filter((id) => id === 9 || id === 16) : (fCat ? [] : [9, 16]);
    const coastLv = {};
    for (const id of coastIds) for (const [c, lv] of Object.entries(L.ph[id] || {})) if (lv >= 2) coastLv[c] = Math.max(coastLv[c] || 0, lv);
    const { deps, coasts } = geoData();
    const coastColor = (c) => (coastLv[c] && (coasts[c] || []).length ? vigFill(coastLv[c]) : null);
    drawFrance(ctx, 120, 280, 400, 390, dep, { line: 0.9, zone, coastColor });
    if (zone !== 'nc') {
    txt('Paris - Petite couronne', 256, 261, 13, 400, '#000', 'center');
    ctx.fillStyle = '#fff'; ctx.fillRect(230, 265, 53, 53);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(230, 265, 53, 53);
    const PI = projector(IDF_BOX, 233, 268, 47, 47);
    for (const c of IDF) { const d = deps[c]; if (!d) continue; ctx.beginPath(); for (const poly of d.polys) pathPoly(ctx, poly, PI); ctx.fillStyle = dep(c); ctx.fill('evenodd'); ctx.strokeStyle = '#000'; ctx.lineWidth = 0.7; ctx.stroke(); }
    // Nouvelle-Calédonie (M-Alert) : petit encart en bas à gauche de la carte.
    if (deps['988']) {
      txt('Nouvelle-Calédonie', 136, 596, 11, 400, '#000', 'center');
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(84, 600, 104, 66);
      const PN = projector([-22.9, -19.5, 163.4, 168.3], 86, 602, 100, 62);
      ctx.beginPath(); for (const poly of deps['988'].polys) pathPoly(ctx, poly, PN);
      ctx.fillStyle = dep('988'); ctx.fill('evenodd'); ctx.strokeStyle = '#000'; ctx.lineWidth = 0.6; ctx.stroke();
      const ncCol = coastColor('988');
      if (ncCol) strokeCoasts(ctx, [{ lines: coasts['988'] || [], color: ncCol }], PN, 0.9 * 4);
    }
    }
    // Décompte et couleurs.
    const counts = {};
    for (const [c, v] of Object.entries(big)) if (v >= 2 && (zone === 'nc' ? c === '988' : c !== '988')) counts[v] = (counts[v] || 0) + 1;
    const lvls = [5, 4, 3, 2].filter((l) => counts[l]);
    let cx0 = 80;
    if (!lvls.length) txt(zone === 'nc' ? 'Pas de vigilance en Nouvelle-Calédonie' : 'Aucun département en vigilance', 80, 705, 12);
    // Décompte sur une ou plusieurs lignes, sans déborder sur la légende des couleurs (x = 460).
    let cy1 = 705;
    lvls.forEach((l, i) => {
      const n = String(counts[l]);
      const rest = zone === 'nc' ? `en ${VIG_WORD[l]}` : ` département${counts[l] > 1 ? 's' : ''} en ${VIG_WORD[l]}${i < lvls.length - 1 ? ',' : ''}`;
      if (zone === 'nc') { txt(`Nouvelle-Calédonie ${rest}`, 80, cy1, 12, 700); return; }
      ctx.font = '700 12px Arial'; const wn = ctx.measureText(n).width;
      ctx.font = '400 12px Arial'; const wr = ctx.measureText(rest).width;
      if (cx0 > 80 && cx0 + wn + 4 + wr > 450) { cx0 = 80; cy1 += 16; }
      txt(n, cx0, cy1, 12, 700); cx0 += wn + 4;
      txt(rest, cx0, cy1, 12); cx0 += wr + 6;
    });
    txt('» Définition des couleurs', 460, 686, 14, 400, '#1a0dab');
    txt('de la Vigilance', 460, 704, 14, 400, '#1a0dab');
    [[1, 'Vert : pas de vigilance particulière'], [2, 'Jaune : soyez attentifs'], [3, 'Orange : soyez très vigilants'], [4, 'Rouge : vigilance absolue']].forEach(([l, t], i) => {
      ctx.fillStyle = vigFill(l); ctx.fillRect(460, 716 + i * 18, 12, 12); ctx.strokeStyle = '#000'; ctx.lineWidth = 0.5; ctx.strokeRect(460, 716 + i * 18, 12, 12);
      txt((cb() ? M.levelGlyph(l) + ' ' : '') + t, 478, 726 + i * 18, 11);
    });
    if (o.outlook) txt('Après-demain : prévision M-Alert (vent, vagues-submersion, pluie-inondation).', 80, 800, 12, 400, '#444');
    txt('Vigilance Météo-France et alertes M-Alert (la plus forte des deux) · crues : Vigicrues', 80, 820, 11, 400, '#666');
    // Chronologie.
    const rows = fCat ? [] : REPORT_PHEN.filter((p) => (!fPh || String(p.id) === fPh[1]) && (p.rivers ? Math.max(crueLv, topOf(4)) : topOf(p.id)) >= 2);
    const tx = 812; const tw = 335; const ty = 45;
    const nRows = Math.max(1, rows.length);
    ctx.fillStyle = '#000'; ctx.fillRect(tx - 1.5, ty, 3, 30 + nRows * 20 + 4); ctx.fillRect(tx + tw - 1.5, ty, 3, 30 + nRows * 20 + 4);
    txt(o.dayLabel, tx + tw / 2, ty + 11, 12, 700, BLUE, 'center');
    for (let hh = 0; hh <= 24; hh += 3) {
      const xx = tx + (tw * hh) / 24;
      txt(String(hh % 24).padStart(2, '0'), xx, ty + 32, 12, 400, '#000', 'center');
      ctx.fillStyle = '#000'; ctx.fillRect(xx - 1, ty + 34, 2, 6);
    }
    const now = Date.now();
    rows.forEach((p, i) => {
      const ry = ty + 40 + i * 20;
      ctx.fillStyle = i % 2 ? '#fff' : '#f2f2f2'; ctx.fillRect(670, ry, tx - 670, 20);
      txt(p.name, 674, ry + 14, 12);
      if (p.rivers) {
        ctx.fillStyle = '#fffbd6'; ctx.fillRect(tx, ry + 1, tw, 18);
        ctx.strokeStyle = vigFill(Math.max(crueLv, topOf(4))); ctx.lineWidth = 1.5; ctx.strokeRect(tx, ry + 1, tw, 18);
        txt('Chronologie détaillée : voir Vigicrues', tx + tw / 2, ry + 14, 12, 400, '#1a0dab', 'center');
        return;
      }
      for (let hh = 0; hh < 24; hh++) {
        const t0 = o.dayStart + hh * 3600000; const t1 = t0 + 3600000;
        let lv = 1;
        for (const sl of L.slots[p.id] || []) if (Date.parse(sl.begin) < t1 && Date.parse(sl.end) > t0) lv = Math.max(lv, sl.level);
        ctx.fillStyle = t1 <= now ? '#cccccc' : vigFill(lv);
        ctx.fillRect(tx + (tw * hh) / 24, ry + 1, tw / 24, 18);
        ctx.fillStyle = hh % 3 === 0 ? '#000' : '#666'; ctx.fillRect(tx + (tw * hh) / 24, ry + (hh % 3 === 0 ? 1 : 3), hh % 3 === 0 ? 1.2 : 0.8, hh % 3 === 0 ? 18 : 12);
      }
    });
    if (!rows.length) txt(fCat ? 'Chronologie : phénomènes météo seulement' : 'Aucun phénomène en vigilance', tx + tw / 2, ty + 55, 12, 400, '#444', 'center');
    // Petites cartes (3 × 3).
    const gx = 670; const gy = 268; const cw = 191; const chh = 191;
    REPORT_PHEN.forEach((p, i) => {
      const cx = gx + (i % 3) * cw; const cy = gy + Math.floor(i / 3) * chh;
      const lv = L.ph[p.id] || {};
      const off = Boolean(offSeason[p.id]);
      const top = p.rivers ? Math.max(crueLv, topOf(4)) : topOf(p.id);
      txt(p.name, cx + cw / 2 - 12, cy + 24, 14, 400, '#000', 'center', cw - 60);
      // Pastille du phénomène : couleur du niveau le plus fort, pictogramme.
      ctx.beginPath(); ctx.arc(cx + cw - 22, cy + 22, 16, 0, Math.PI * 2);
      ctx.fillStyle = off ? '#fff' : vigFill(top); ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.stroke();
      drawPicto(ctx, p.id, cx + cw - 22, cy + 22, 16);
      const out = (c) => (p.mountain && !MOUNTAIN.has(c)) || p.coast || p.rivers;
      if (off) {
        drawFrance(ctx, cx + 22, cy + 40, cw - 44, chh - 52, () => '#fff', { line: 0, zone });
        txt('Hors Période', cx + cw / 2, cy + chh / 2 + 8, 11, 400, '#000', 'center');
        txt(p.id === 6 ? 'Canicule' : 'Grand Froid', cx + cw / 2, cy + chh / 2 + 22, 11, 400, '#000', 'center');
      } else {
        drawFrance(ctx, cx + 14, cy + 40, cw - 28, chh - 50, (c) => (out(c) && zone !== 'nc' ? '#fff' : vigFill(lv[c] || 1)), {
          line: 0.45, zone,
          coastColor: p.coast ? (c) => ((geoData().coasts[c] || []).length ? vigFill(lv[c] || 1) : null) : null,
          rivers: p.rivers ? o.rivers || null : null,
        });
        // Petite couronne (sauf côtes, montagne, crues).
        if (!p.coast && !p.mountain && !p.rivers && zone !== 'nc') {
          txt('Paris - Petite couronne', cx + 30, cy + 34, 5, 400, '#000', 'center');
          ctx.fillStyle = '#fff'; ctx.fillRect(cx + 20, cy + 36, 18, 18); ctx.strokeStyle = '#000'; ctx.lineWidth = 0.6; ctx.strokeRect(cx + 20, cy + 36, 18, 18);
          const Pi = projector(IDF_BOX, cx + 21, cy + 37, 16, 16);
          for (const c of IDF) { const d = deps[c]; if (!d) continue; ctx.beginPath(); for (const poly of d.polys) pathPoly(ctx, poly, Pi); ctx.fillStyle = vigFill(lv[c] || 1); ctx.fill('evenodd'); ctx.strokeStyle = '#000'; ctx.lineWidth = 0.3; ctx.stroke(); }
        }
      }
      // Phénomène filtré : sa petite carte encadrée.
      const sel = fPh && String(p.id) === fPh[1];
      ctx.strokeStyle = sel ? BLUE : '#cfcfcf'; ctx.lineWidth = sel ? 3 : 2; ctx.strokeRect(cx, cy, cw, chh);
    });
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1.2; ctx.strokeRect(gx, gy, cw * 3, chh * 3);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return canvas;
  }

  /** PDF minimal : une image JPEG par page (paysage A4). images : [{ data: Uint8Array (JPEG), w, h }]. */
  function pdfFromJpegs(images) {
    const enc = new TextEncoder();
    const chunks = []; const offsets = []; let size = 0;
    const push = (b) => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); size += u.length; };
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const n = images.length;
    // Objets : 1 catalogue, 2 pages, puis par page : page, contenu, image.
    const obj = (id, body) => { offsets[id] = size; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };
    const PW = 842; const PH = 595;
    obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
    images.forEach((im, i) => {
      const pid = 3 + i * 3; const cid = pid + 1; const iid = pid + 2;
      obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im${i} ${iid} 0 R >> >> /Contents ${cid} 0 R >>`));
      const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im${i} Do Q`;
      obj(cid, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
      obj(iid, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n`); push(im.data); push('\nendstream'); });
    });
    const xref = size;
    const total = 3 + n * 3;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let id = 1; id < total; id++) x += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    push(x);
    push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: 'application/pdf' });
  }


  // ---------- PDF vectoriel (net à tous les zooms) ----------
  // Contexte de dessin « PDF » : mêmes appels que le canevas 2D (tracés, arcs, textes, transformations),
  // traduits en commandes PDF au lieu de pixels. Polices standard du PDF (Helvetica, Helvetica-Bold,
  // codage WinAnsi), largeurs des lettres d'Adobe pour mesurer et centrer les textes comme le canevas.
  const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
  const HELV_B = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556];
  const WIN_EXTRA = { 8364: 128, 8218: 130, 402: 131, 8222: 132, 8230: 133, 8224: 134, 8225: 135, 710: 136, 8240: 137, 352: 138, 8249: 139, 338: 140, 381: 142, 8216: 145, 8217: 146, 8220: 147, 8221: 148, 8226: 149, 8211: 150, 8212: 151, 732: 152, 8482: 153, 353: 154, 8250: 155, 339: 156, 382: 158, 376: 159, 0x202f: 160, 0x2009: 32, 0x25b6: 187 };
  const winCode = (ch) => {
    const c = ch.codePointAt(0);
    if ((c >= 32 && c < 127) || (c >= 160 && c <= 255)) return c;
    return WIN_EXTRA[c] || 63; // « ? » pour un caractère hors du codage
  };
  const cssColor = (v) => {
    const s = String(v || '#000').trim();
    let m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) return [...m[1]].map((h) => parseInt(h + h, 16) / 255).concat(1);
    m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).concat(m[2] ? parseInt(m[2], 16) / 255 : 1);
    m = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : 1]; }
    if (/^white$/i.test(s)) return [1, 1, 1, 1];
    return [0, 0, 0, 1];
  };
  const f2 = (v) => (Math.round(v * 100) / 100).toString();

  class PdfContext {
    constructor() {
      this.out = []; this.alphas = new Map(); this.path = []; this.pts = [];
      this.st = { m: [1, 0, 0, 1, 0, 0], fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', globalAlpha: 1 };
      this.stack = []; this.cur = null; this.start = null; this.simplify = 0;
      for (const k of ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'font', 'textAlign', 'textBaseline', 'globalAlpha']) {
        Object.defineProperty(this, k, { get: () => this.st[k], set: (v) => { this.st[k] = v; } });
      }
    }
    save() { this.stack.push({ ...this.st, m: this.st.m.slice() }); }
    restore() { if (this.stack.length) this.st = this.stack.pop(); }
    setTransform(a, b, c, d, e, f) { this.st.m = [a, b, c, d, e, f]; }
    transform(a, b, c, d, e, f) {
      const [A, B, C, D, E, F] = this.st.m;
      this.st.m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
    }
    translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
    scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
    rotate(t) { this.transform(Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t), 0, 0); }
    tp(x, y) { const m = this.st.m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
    scaleOf() { const m = this.st.m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; }
    beginPath() { this.path = []; this.cur = null; this.start = null; this.last = null; }
    moveTo(x, y) { const p = this.tp(x, y); this.path.push(`${f2(p[0])} ${f2(p[1])} m`); this.cur = [x, y]; this.start = [x, y]; this.last = p; }
    lineTo(x, y) {
      if (!this.cur) { this.moveTo(x, y); return; }
      const p = this.tp(x, y);
      this.cur = [x, y];
      // Contours des petites cartes : points trop proches (moins d'un dixième de pixel imprimé) sautés.
      if (this.simplify && this.last && Math.abs(p[0] - this.last[0]) < this.simplify && Math.abs(p[1] - this.last[1]) < this.simplify) return;
      this.path.push(`${f2(p[0])} ${f2(p[1])} l`); this.last = p;
    }
    bezierCurveTo(a, b, c, d, x, y) {
      if (!this.cur) this.moveTo(a, b);
      const p1 = this.tp(a, b); const p2 = this.tp(c, d); const p = this.tp(x, y);
      this.path.push(`${f2(p1[0])} ${f2(p1[1])} ${f2(p2[0])} ${f2(p2[1])} ${f2(p[0])} ${f2(p[1])} c`); this.cur = [x, y]; this.last = p;
    }
    quadraticCurveTo(cx, cy, x, y) {
      if (!this.cur) this.moveTo(cx, cy);
      const [x0, y0] = this.cur;
      this.bezierCurveTo(x0 + (2 / 3) * (cx - x0), y0 + (2 / 3) * (cy - y0), x + (2 / 3) * (cx - x), y + (2 / 3) * (cy - y), x, y);
    }
    arc(x, y, r, a0, a1, ccw = false) {
      let d = a1 - a0;
      if (!ccw) { if (d < 0 || (d === 0 && a1 !== a0)) d = (d % (2 * Math.PI)) + 2 * Math.PI; if (a1 - a0 >= 2 * Math.PI) d = 2 * Math.PI; } else { if (d > 0) d = (d % (2 * Math.PI)) - 2 * Math.PI; if (a0 - a1 >= 2 * Math.PI) d = -2 * Math.PI; }
      const sx = x + r * Math.cos(a0); const sy = y + r * Math.sin(a0);
      if (this.cur) this.lineTo(sx, sy); else this.moveTo(sx, sy);
      const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) - 1e-9));
      const step = d / n; const k = (4 / 3) * Math.tan(step / 4);
      let t = a0;
      for (let i = 0; i < n; i++) {
        const t2 = t + step;
        const c1 = [x + r * (Math.cos(t) - k * Math.sin(t)), y + r * (Math.sin(t) + k * Math.cos(t))];
        const c2 = [x + r * (Math.cos(t2) + k * Math.sin(t2)), y + r * (Math.sin(t2) - k * Math.cos(t2))];
        this.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], x + r * Math.cos(t2), y + r * Math.sin(t2));
        t = t2;
      }
    }
    closePath() { this.path.push('h'); if (this.start) { this.cur = this.start.slice(); this.last = this.tp(...this.start); } }
    rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
    roundRect(x, y, w, h, r = 0) {
      r = Math.min(Number(r) || 0, w / 2, h / 2);
      this.moveTo(x + r, y); this.lineTo(x + w - r, y); this.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
      this.lineTo(x + w, y + h - r); this.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
      this.lineTo(x + r, y + h); this.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
      this.lineTo(x, y + r); this.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5); this.closePath();
    }
    gs(alpha) {
      if (alpha >= 0.999) return '';
      const a = Math.round(alpha * 100) / 100;
      if (!this.alphas.has(a)) this.alphas.set(a, `A${this.alphas.size}`);
      return `/${this.alphas.get(a)} gs `;
    }
    paint(op, style, path = this.path) {
      if (!path.length) return;
      const [r, g, b, a] = cssColor(style);
      const alpha = a * (this.st.globalAlpha ?? 1);
      if (alpha <= 0) return;
      let pre = this.gs(alpha);
      if (op === 'S') {
        const cap = { butt: 0, round: 1, square: 2 }[this.st.lineCap] || 0;
        const join = { miter: 0, round: 1, bevel: 2 }[this.st.lineJoin] || 0;
        pre += `${f2(this.st.lineWidth * this.scaleOf())} w ${cap} J ${join} j ${f2(r)} ${f2(g)} ${f2(b)} RG `;
      } else pre += `${f2(r)} ${f2(g)} ${f2(b)} rg `;
      this.out.push(`q ${pre}\n${path.join('\n')}\n${op} Q`);
    }
    fill(rule) { this.paint(rule === 'evenodd' ? 'f*' : 'f', this.st.fillStyle); }
    stroke() { this.paint('S', this.st.strokeStyle); }
    clip() { /* le rapport n'en a pas besoin */ }
    clearRect() {}
    fillRect(x, y, w, h) { const keep = [this.path, this.cur, this.start, this.last]; this.beginPath(); this.rect(x, y, w, h); this.fill(); [this.path, this.cur, this.start, this.last] = keep; }
    strokeRect(x, y, w, h) { const keep = [this.path, this.cur, this.start, this.last]; this.beginPath(); this.rect(x, y, w, h); this.stroke(); [this.path, this.cur, this.start, this.last] = keep; }
    fontOf() {
      const f = String(this.st.font);
      const size = Number((/([\d.]+)px/.exec(f) || [])[1]) || 10;
      const w = /(^|\s)(bold|[6-9]00)(\s|$)/.test(f);
      return { size, bold: w };
    }
    measureText(t) {
      const { size, bold } = this.fontOf();
      const W = bold ? HELV_B : HELV;
      let u = 0;
      for (const ch of String(t)) { const c = winCode(ch); u += W[c - 32] || 556; }
      return { width: (u * size) / 1000, actualBoundingBoxAscent: size * 0.72, actualBoundingBoxDescent: size * 0.21 };
    }
    fillText(t, x, y, max) {
      t = String(t);
      if (!t) return;
      const { size, bold } = this.fontOf();
      let w = this.measureText(t).width;
      let hz = 1;
      if (max && w > max) { hz = max / w; w = max; }
      const al = this.st.textAlign;
      if (al === 'center') x -= w / 2; else if (al === 'right' || al === 'end') x -= w;
      const bl = this.st.textBaseline;
      if (bl === 'middle') y += size * 0.35; else if (bl === 'top' || bl === 'hanging') y += size * 0.76; else if (bl === 'bottom' || bl === 'ideographic') y -= size * 0.21;
      const [px, py] = this.tp(x, y);
      const s = this.scaleOf();
      const [r, g, b, a] = cssColor(this.st.fillStyle);
      let str = '';
      for (const ch of t) {
        const c = winCode(ch);
        str += c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : c < 127 ? String.fromCharCode(c) : `\\${c.toString(8).padStart(3, '0')}`;
      }
      this.out.push(`q ${this.gs(a * (this.st.globalAlpha ?? 1))}${f2(r)} ${f2(g)} ${f2(b)} rg BT /${bold ? 'F2' : 'F1'} ${f2(size * s)} Tf ${f2(hz * 100)} Tz 1 0 0 -1 ${f2(px)} ${f2(py)} Tm (${str}) Tj ET Q`);
    }
    strokeText() {}
    content() { return this.out.join('\n'); }
  }

  /**
   * PDF vectoriel : une page par contexte (paysage A4, dessin de W × H unités ramené à la page).
   * pages : [{ ctx: PdfContext, w, h }]. Contenu compressé (deflate) si le navigateur le permet.
   */
  async function pdfFromVector(pages) {
    const enc = new TextEncoder();
    const deflate = async (u8) => {
      if (typeof CompressionStream !== 'function') return null;
      try {
        const cs = new CompressionStream('deflate');
        const buf = await new Response(new Blob([u8]).stream().pipeThrough(cs)).arrayBuffer();
        return new Uint8Array(buf);
      } catch (_) { return null; }
    };
    const chunks = []; const offsets = []; let size = 0;
    const push = (b) => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); size += u.length; };
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const obj = (id, body) => { offsets[id] = size; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };
    const PW = 842; const PH = 595;
    const n = pages.length;
    // 1 catalogue, 2 pages, 3 et 4 polices, puis par page : page, contenu.
    obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`));
    obj(3, () => push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    obj(4, () => push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
    for (let i = 0; i < n; i++) {
      const pg = pages[i];
      const k = Math.min(PW / pg.w, PH / pg.h);
      const alphas = [...pg.ctx.alphas.entries()].map(([a, name]) => `/${name} << /ca ${a} /CA ${a} >>`).join(' ');
      obj(5 + i * 2, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${alphas ? ` /ExtGState << ${alphas} >>` : ''} >> /Contents ${6 + i * 2} 0 R >>`));
      const raw = enc.encode(`${f2(k)} 0 0 ${f2(-k)} ${f2((PW - pg.w * k) / 2)} ${f2(PH - (PH - pg.h * k) / 2)} cm\n${pg.ctx.content()}`);
      const z = await deflate(raw);
      obj(6 + i * 2, () => { push(`<< /Length ${(z || raw).length}${z ? ' /Filter /FlateDecode' : ''} >>\nstream\n`); push(z || raw); push('\nendstream'); });
    }
    const xref = size;
    const total = 5 + n * 2;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let id = 1; id < total; id++) x += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    push(x);
    push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: 'application/pdf' });
  }

  /**
   * Heure de la dernière modification de la Vigilance M-Alert : vigilance Météo-France (ou
   * corrections manuelles), prévision M-Alert d'après-demain et alertes M-Alert affichées dans le
   * rapport (créées ou modifiées, ex. une alerte vagues-submersion).
   */
  function vigModifiedAt(vig, alerts, days) {
    const times = [];
    const add = (v) => { const t = Date.parse(v); if (Number.isFinite(t)) times.push(t); };
    if (vig) {
      add(vig.updatedAt);
      for (const p of vig.periods || []) add(p.updatedAt);
      if (vig.outlook) add(vig.outlook.updatedAt);
    }
    for (const a of alerts || []) {
      if (!a || a.test || a.pending || a.cancelledAt) continue;
      const from = Date.parse(a.createdAt);
      const to = a.noEnd ? Infinity : Date.parse(a.expiresAt);
      if (!Number.isFinite(from) || !days.some(([d0, d1]) => from < d1 && to > d0)) continue;
      const rows = a.forecastTable && Array.isArray(a.forecastTable.rows) ? a.forecastTable.rows : null;
      const level = rows ? Math.max(0, ...rows.map((r) => Number(r && r.level) || 0)) : Number(a.level) || 0;
      if (level < 2) continue;
      add(a.updatedAt || a.createdAt);
    }
    return times.length ? Math.max(...times) : Date.now();
  }

  /**
   * Rapport PDF de la vigilance M-Alert : aujourd'hui, demain (et après-demain si la prévision M-Alert
   * existe). vig : vigilance diffusée (periods, outlook, updatedAt) ; alerts : alertes en cours ;
   * rivers : tracés Vigicrues (facultatif). Renvoie un Blob PDF.
   */
  async function vigilancePdf({ vig, alerts, rivers = null, filter = null }) {
    const tz = 'Europe/Paris';
    const fmt = (d, opt) => new Date(d).toLocaleString('fr-FR', { timeZone: tz, ...opt });
    const pages = [];
    const periods = ((vig && vig.periods) || []).slice(0, 2);
    const names = ['Aujourd\'hui', 'Demain', 'Après-demain'];
    const list = periods.map((p, i) => ({ p, i }));
    if (vig && vig.outlook) list.push({ p: vig.outlook, i: 2, outlook: true });
    const days = list.map(({ p }) => {
      const start = p.begin ? Date.parse(p.begin) : Date.parse(`${p.date}T00:00:00+01:00`);
      return [start, p.end ? Date.parse(p.end) : start + 86400000];
    });
    const issued = fmt(vigModifiedAt(vig, alerts, days), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
    for (const { p, i, outlook } of list) {
      const start = p.begin ? Date.parse(p.begin) : Date.parse(`${p.date}T00:00:00+01:00`);
      const end = p.end ? Date.parse(p.end) : start + 86400000;
      const day = fmt(start + 3 * 3600000, { weekday: 'long', day: 'numeric', month: 'long' });
      // Page vectorielle : tracés et textes du PDF (nets à tous les zooms), pas une image.
      const ctx = new PdfContext();
      const c = { width: 0, height: 0, getContext: () => ctx };
      const full = fmt(start + 3 * 3600000, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      drawVigReport(c, { period: p, alerts, dayTitle: `${names[i]} : ${day}`, dayLabel: `${names[i]} ${full}`, dayStart: start, dayEnd: end, issued, rivers, outlook, filter });
      pages.push({ ctx, w: c.width, h: c.height });
    }
    if (!pages.length) throw new Error('Vigilance pas encore reçue.');
    return pdfFromVector(pages);
  }

  // Vigicrues : tronçons de rivières (tracés [lon, lat]) et leur niveau, dessinés sur la carte d'une
  // alerte crues, pluie-inondation ou inondation (mini-carte et carte plein écran de l'OBS).
  let riverSections = null;
  function setRivers(data) { riverSections = data && Array.isArray(data.sections) ? data.sections : null; }
  const isFloodMap = (a) => Boolean(a) && (a.category || 'meteo') === 'meteo' && [2, 4, 12].includes(Number(a.phenomenon));

  /** Quatre champs fixes du bandeau BFMTV : [nom, travail, titre rouge, description]. */
  function infoBandLines(infoLines) {
    const src = Array.isArray(infoLines) ? infoLines : [];
    // Ancien format (trois champs : nom et travail, titre, description) : travail vide.
    if (src.length === 3 && !src[3]) return [String(src[0] || '').trim(), '', String(src[1] || '').trim(), String(src[2] || '').trim()];
    return [0, 1, 2, 3].map((i) => String(src[i] || '').trim());
  }
  function infoBandMetrics(H, infoLines) {
    const info = infoBandLines(infoLines);
    const creditH = (info[0] || info[1]) ? Math.round(H * 0.043) : 0;
    const headlineH = info[2] ? Math.round(H * 0.073) : 0;
    const descriptionH = info[3] ? Math.round(H * 0.084) : 0;
    const bandH = creditH + headlineH + descriptionH;
    return { info, creditH, headlineH, descriptionH, bandH, bandY: H - bandH };
  }
  /**
   * Habillage en bas, inspiré de BFMTV, mais sans les cartouches « URGENT » et « ALERTE INFO » :
   * 1. nom et travail sur blanc ; 2. titre sur rouge ; 3. description sur blanc.
   * Chaque partie est facultative (case vide : hauteur nulle) ; les quatre fonctions restent fixes.
   */
  function drawInfoBand(ctx, W, H, infoLines) {
    const { info, creditH, headlineH, descriptionH, bandH, bandY } = infoBandMetrics(H, infoLines);
    if (!bandH) return 0;
    const padX = Math.round(W * 0.04);
    let y = bandY;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    if (creditH) {
      // Nom noir gras, travail bleu juste après, sur fond blanc.
      const name = info[0];
      const job = info[1];
      let fs = Math.round(H * 0.027);
      let gap = 0;
      for (; fs >= 11; fs -= 1) {
        ctx.font = `800 ${fs}px ${FONT}`; const nw = name ? ctx.measureText(name).width : 0;
        ctx.font = `700 ${fs}px ${FONT}`; const jw = job ? ctx.measureText(job).width : 0;
        gap = name && job ? Math.round(fs * 0.55) : 0;
        if (nw + gap + jw <= W - padX * 2) break;
      }
      gap = name && job ? Math.round(fs * 0.55) : 0;
      ctx.font = `800 ${fs}px ${FONT}`; const nameW = name ? ctx.measureText(name).width : 0;
      ctx.font = `700 ${fs}px ${FONT}`; const jobW = job ? ctx.measureText(job).width : 0;
      const total = nameW + gap + jobW;
      ctx.fillStyle = 'rgba(255,255,255,0.97)';
      ctx.fillRect(0, y, Math.min(W, padX * 2 + total), creditH);
      let x = padX;
      if (name) {
        ctx.font = `800 ${fs}px ${FONT}`; ctx.fillStyle = '#111';
        ctx.fillText(name, x, y + creditH / 2);
        x += nameW + gap;
      }
      if (job) {
        ctx.font = `700 ${fs}px ${FONT}`; ctx.fillStyle = '#17468f';
        ctx.fillText(job, x, y + creditH / 2);
      }
      y += creditH;
    }
    if (headlineH) {
      ctx.fillStyle = '#d60000'; ctx.fillRect(0, y, W, headlineH);
      const title = info[2].toLocaleUpperCase('fr-FR');
      const fs = fitText(ctx, title, W - padX * 2, Math.round(H * 0.045), 15, '900');
      ctx.font = `900 ${fs}px ${FONT}`; ctx.fillStyle = '#fff';
      ctx.fillText(title, padX, y + headlineH / 2);
      y += headlineH;
    }
    if (descriptionH) {
      ctx.fillStyle = 'rgba(255,255,255,0.98)'; ctx.fillRect(0, y, W, descriptionH);
      let fs = Math.round(H * 0.03);
      let lines = [];
      for (; fs >= 12; fs -= 1) {
        ctx.font = `700 ${fs}px ${FONT}`;
        lines = wrap(ctx, info[3], W - padX * 2);
        if (lines.length <= 2) break;
      }
      const lineH = fs * 1.12;
      const firstY = y + descriptionH / 2 - ((lines.length - 1) * lineH) / 2;
      ctx.font = `700 ${fs}px ${FONT}`; ctx.fillStyle = '#111';
      lines.slice(0, 2).forEach((line, i) => ctx.fillText(line, padX, firstY + i * lineH));
    }
    return bandH;
  }

  /**
   * Bandeau d'infos seul, pour un calque OBS transparent : le bandeau est dessiné en bas de la
   * toile, à la taille de l'écran. Renvoie sa hauteur en pixels (0 si aucun texte).
   */
  function drawInfoBandCanvas(canvas, infoLines, { width = 1920, height = 1080 } = {}) {
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    return drawInfoBand(ctx, width, height, infoLines);
  }

  /**
   * Carte de vigilance d'un phénomène (comme à la télévision) : tous les départements de métropole
   * colorés selon leur niveau (vert si pas de vigilance), titre « VIGILANCE », nom du phénomène et
   * légende des niveaux Jaune, Orange, Rouge, Majeure. Fixe (pas de clignotement).
   * infoLines / infoShow : bandeau d'infos universel (quatre champs fixes), affiché seulement si infoShow.
   */
  function drawVigilanceMap(canvas, alert, { width = 1920, height = 1080, zoom = null, view = null, infoLines = null, infoShow = true } = {}) {
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const W = width; const H = height;
    ctx.clearRect(0, 0, W, H);
    // Fond : mer bleu profond, halo plus clair derrière la France.
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0a2480'); bg.addColorStop(0.5, '#123fa8'); bg.addColorStop(1, '#091f70');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * 0.36, H * 0.52, H * 0.05, W * 0.36, H * 0.52, H * 0.62);
    glow.addColorStop(0, 'rgba(90,150,255,0.32)'); glow.addColorStop(1, 'rgba(10,30,110,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

    const phenIds = (alert.phenomena && alert.phenomena.length ? alert.phenomena : [Number(alert.phenomenon)]).map(Number).filter((id) => id >= 1 && id <= 16);
    // Les quatre champs gardent une fonction fixe : nom, travail, titre rouge, description.
    // Ne pas supprimer les champs vides ici, sinon le titre prendrait la place du nom.
    const info = infoBandLines(infoLines != null ? infoLines : alert.infoLines);
    const { deps, coasts } = geoData();
    const { box, rect, levels } = vigFrameBox(alert, { width, height, zoom, view });
    const { panelW } = rect;
    const P = projector(box, rect.x, rect.y, rect.w, rect.h);
    const fillOf = (code) => vigFill(Math.max(1, Math.min(5, Number(levels[code]) || 1))) || vigFill(1);

    // Remplissage des départements, puis contours blancs par-dessus (limités à la carte : la vue
    // zoomée ou déplacée ne déborde ni sur le panneau ni sur l'encart).
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    for (const code of Object.keys(deps)) {
      if (code === '988' || !deps[code]) continue;
      ctx.beginPath();
      for (const poly of deps[code].polys) pathPoly(ctx, poly, P);
      ctx.fillStyle = fillOf(code); ctx.fill('evenodd');
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = Math.max(1.5, W * 0.0016); ctx.lineJoin = 'round';
    for (const code of Object.keys(deps)) {
      if (code === '988' || !deps[code]) continue;
      ctx.beginPath();
      for (const poly of deps[code].polys) pathPoly(ctx, poly, P);
      ctx.stroke();
    }
    // Vagues-submersion / forte houle : tracé le long de la côte, à la couleur du niveau du
    // phénomène (comme sur la carte Vigicrues et les alertes), par-dessus les départements.
    const phLv = alert.depPhenLevels || {};
    const coastLv = {};
    for (const id of [9, 16]) {
      for (const [code, lv] of Object.entries(phLv[id] || {})) {
        if (Number(lv) >= 2 && (coasts[code] || []).length) coastLv[code] = Math.max(coastLv[code] || 0, Number(lv));
      }
    }
    const strokeCoast = (Pr, onlyNC) => {
      const cw = Math.max(4, W * 0.004);
      const entries = Object.entries(coastLv).filter(([code]) => (code === '988') === onlyNC);
      if (!entries.length) return;
      const strokeAll = (col, lw) => {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (const [code] of entries) {
          for (const line of coasts[code] || []) {
            ctx.beginPath();
            line.forEach(([la, lo], i) => { const [x, y] = Pr(la, lo); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
            ctx.stroke();
          }
        }
      };
      // Double liseré sombre puis clair : le tracé reste détaché des départements de même couleur.
      strokeAll('rgba(0,0,0,0.92)', cw + Math.max(2.4, W * 0.0018));
      strokeAll('rgba(255,255,255,0.96)', cw + Math.max(1.2, W * 0.0009));
      for (const [code, lv] of entries) {
        ctx.strokeStyle = vigFill(lv); ctx.lineWidth = cw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        for (const line of coasts[code] || []) {
          ctx.beginPath();
          line.forEach(([la, lo], i) => { const [x, y] = Pr(la, lo); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
          ctx.stroke();
        }
      }
    };
    strokeCoast(P, false);
    // Comme sur les cartes de télévision : le pictogramme est posé directement sur chaque
    // département concerné, et non dans le panneau de titre. Si plusieurs phénomènes touchent le
    // même département, leurs pictogrammes sont rapprochés autour de son centre.
    for (const [code, level] of Object.entries(levels)) {
      const d = deps[code];
      if (code === '988' || !d || Number(level) < 2) continue;
      const ids = alert.depPhenomena && Array.isArray(alert.depPhenomena[code])
        ? [...new Set(alert.depPhenomena[code].map(Number))]
        : phenIds;
      if (!ids.length) continue;
      const [lat, lon] = labelPoint(d);
      const [cx, cy] = P(lat, lon);
      const shown = ids.slice(0, 3);
      const radius = Math.max(8, Math.round(H * (shown.length > 1 ? 0.012 : 0.015)));
      const gap = radius * 1.45;
      shown.forEach((id, i) => {
        const x = cx + (i - (shown.length - 1) / 2) * gap;
        ctx.beginPath(); ctx.arc(x, cy, radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = Math.max(1, W * 0.0008); ctx.stroke();
        drawPicto(ctx, id, x, cy, radius * 0.82);
      });
      // Mode daltonien : symbole du niveau sous les pictogrammes.
      if (cb() && Number(level) >= 2) {
        const gs = Math.round(radius * 1.8);
        ctx.font = `900 ${gs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, gs / 5); ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(M.levelGlyph(level), cx, cy + radius * 1.55);
        ctx.fillStyle = '#fff'; ctx.fillText(M.levelGlyph(level), cx, cy + radius * 1.55);
      }
    }
    ctx.restore();

    // Habillage d'infos (style BFMTV) : cartouche du nom, titre rouge, description blanche.
    // Chaque partie est facultative et l'encart Nouvelle-Calédonie remonte si l'habillage est présent.
    const { bandH } = infoBandMetrics(H, infoShow ? info : []);
    // Nouvelle-Calédonie : encart en bas à gauche si un phénomène la concerne.
    const ncPh = [15, 16].some((id) => phenIds.includes(id));
    if ((Number(levels['988']) >= 2 || ncPh) && deps['988']) {
      const inset = { x: W * 0.025, y: Math.round(bandH ? H * 0.5 : H * 0.71), w: W * 0.135, h: H * 0.235 };
      ctx.fillStyle = 'rgba(8,26,96,0.72)'; ctx.fillRect(inset.x, inset.y, inset.w, inset.h);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = Math.max(1, W * 0.0012); ctx.strokeRect(inset.x, inset.y, inset.w, inset.h);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.font = `700 ${Math.round(H * 0.024)}px ${FONT}`;
      ctx.fillText('Nouvelle-Calédonie', inset.x + W * 0.006, inset.y + H * 0.012);
      const PN = projector([-22.9, -19.5, 163.4, 168.3], inset.x + W * 0.007, inset.y + H * 0.048, inset.w - W * 0.014, inset.h - H * 0.06);
      ctx.beginPath();
      for (const poly of deps['988'].polys) pathPoly(ctx, poly, PN);
      ctx.fillStyle = fillOf('988'); ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(1, W * 0.001); ctx.stroke();
      strokeCoast(PN, true);
      const ncIds = alert.depPhenomena && Array.isArray(alert.depPhenomena['988'])
        ? [...new Set(alert.depPhenomena['988'].map(Number))]
        : (Number(levels['988']) >= 2 ? phenIds : []);
      if (ncIds.length) {
        const [lat, lon] = labelPoint(deps['988']);
        const [cx, cy] = PN(lat, lon);
        const shown = ncIds.slice(0, 3);
        const radius = Math.max(7, Math.round(H * 0.012));
        const gap = radius * 1.45;
        shown.forEach((id, i) => {
          const x = cx + (i - (shown.length - 1) / 2) * gap;
          ctx.beginPath(); ctx.arc(x, cy, radius, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = Math.max(1, W * 0.0008); ctx.stroke();
          drawPicto(ctx, id, x, cy, radius * 0.82);
        });
      }
      if (cb() && Number(levels['988']) >= 2) {
        const [lat, lon] = labelPoint(deps['988']);
        const [gx, gy] = PN(lat, lon);
        const gs = Math.max(10, Math.round(H * 0.022));
        ctx.font = `900 ${gs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, gs / 5); ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(M.levelGlyph(levels['988']), gx, gy + H * 0.065);
        ctx.fillStyle = '#fff'; ctx.fillText(M.levelGlyph(levels['988']), gx, gy + H * 0.065);
      }
    }

    // Panneau de droite : titre bleu « VIGILANCE », jour, noms des phénomènes, légende, note, commentaire.
    const px = W - panelW - W * 0.022;
    const titleH = Math.round(H * 0.086);
    const titleY = Math.round(H * 0.07);
    ctx.fillStyle = '#1a3fe0'; ctx.fillRect(px, titleY, panelW, titleH);
    const tfs = fitText(ctx, 'VIGILANCE', panelW * 0.9, Math.round(titleH * 0.66), 12, '800');
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `800 ${tfs}px ${FONT}`;
    ctx.fillText('VIGILANCE', px + panelW / 2, titleY + titleH * 0.54);

    // Jour choisi dans le sender, juste sous « VIGILANCE ».
    const dayLabels = ['Aujourd’hui', 'Demain', 'Après-demain'];
    const dayH = Math.round(H * 0.052);
    const dayY = titleY + titleH + Math.round(H * 0.016);
    ctx.fillStyle = '#fff'; ctx.fillRect(px, dayY, panelW, dayH);
    ctx.fillStyle = '#143a86'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(dayH * 0.58)}px ${FONT}`;
    ctx.fillText(dayLabels[[0, 1, 2].includes(Number(alert.day)) ? Number(alert.day) : 0], px + panelW / 2, dayY + dayH * 0.53);

    // Phénomènes : leurs noms seulement ; les pictogrammes sont sur les départements concernés.
    const shown = phenIds.slice(0, 3);
    const hasMore = phenIds.length > shown.length;
    const phRowH = Math.round(H * 0.052);
    const phY = dayY + dayH + Math.round(H * 0.012);
    const phH = Math.max(1, shown.length + (hasMore ? 0.65 : 0)) * phRowH;
    ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.fillRect(px, phY, panelW, phH);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const phFs = Math.round(phRowH * 0.62);
    shown.forEach((id, i) => {
      const k = (M && M.alertKind ? M.alertKind({ category: 'meteo', phenomenon: id }) : null) || { name: `phénomène ${id}` };
      const label = k.name;
      const fs = fitText(ctx, label, panelW * 0.86, phFs, 11, '700');
      ctx.font = `700 ${fs}px ${FONT}`;
      ctx.fillText(label, px + panelW / 2, phY + phRowH * (i + 0.5));
    });
    if (hasMore) {
      ctx.font = `600 ${Math.round(phRowH * 0.5)}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(`+${phenIds.length - shown.length}`, px + panelW / 2, phY + phRowH * (shown.length + 0.32));
    }

    // Légende : les quatre niveaux de vigilance (Majeure, Rouge, Orange, Jaune).
    const rows = [[5, 'Majeure'], [4, 'Rouge'], [3, 'Orange'], [2, 'Jaune']];
    const lfs = Math.round(H * 0.038);
    const rowH = Math.round(lfs * 1.72);
    const sq = Math.round(lfs * 1.02);
    const pad = Math.round(lfs * 0.62);
    const legX = px + Math.round(panelW * 0.06);
    const legW = Math.round(panelW * 0.88);
    const legH = rows.length * rowH + pad * 2;
    const legY = phY + phH + Math.round(H * 0.018);
    ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.fillRect(legX, legY, legW, legH);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    rows.forEach(([lv, label], i) => {
      const cy = legY + pad + i * rowH + rowH / 2;
      const sx = legX + pad;
      ctx.fillStyle = vigFill(lv); ctx.fillRect(sx, cy - sq / 2, sq, sq);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(1, W * 0.001); ctx.strokeRect(sx, cy - sq / 2, sq, sq);
      ctx.fillStyle = '#fff'; ctx.font = `700 ${lfs}px ${FONT}`;
      ctx.fillText((cb() ? M.levelGlyph(lv) + ' ' : '') + label, sx + sq + Math.round(lfs * 0.45), cy + Math.round(lfs * 0.03));
    });
    // Note sous la légende : vert = pas de vigilance.
    const noteFs = Math.round(H * 0.02);
    const noteY = legY + legH + Math.round(H * 0.026);
    ctx.fillStyle = vigFill(1); ctx.fillRect(legX + pad * 0.4, noteY - noteFs * 0.5, noteFs, noteFs);
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.font = `600 ${noteFs}px ${FONT}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText((cb() ? '● ' : '') + 'Vert : pas de vigilance', legX + pad * 0.4 + noteFs + Math.round(noteFs * 0.45), noteY);

    // Commentaire sous la légende (écrit dans le sender).
    if (alert.comment) {
      const comTop = noteY + noteFs + Math.round(H * 0.02);
      const panelBottom = rect.y + rect.h;
      const avail = Math.max(0, panelBottom - comTop);
      let fs = Math.round(H * 0.024);
      let lines = [String(alert.comment)];
      for (; fs >= 9; fs -= 1) {
        ctx.font = `600 ${fs}px ${FONT}`;
        lines = wrap(ctx, String(alert.comment), legW);
        if (lines.length * fs * 1.3 <= avail) break;
      }
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.font = `600 ${fs}px ${FONT}`;
      const maxLines = Math.max(1, Math.floor(avail / (fs * 1.3)));
      lines.slice(0, maxLines).forEach((line, i) => {
        ctx.fillText(line, legX + pad * 0.4, comTop + i * fs * 1.3);
      });
    }

    // Habillage en bas, inspiré de BFMTV, mais sans les cartouches « URGENT » et « ALERTE INFO » :
    // 1. nom et travail sur blanc ; 2. titre sur rouge ; 3. description sur blanc.
    if (infoShow) drawInfoBand(ctx, W, H, info);
    return canvas;
  }

  function drawTsunamiMap(canvas, alert, on = true, { width = 1920, height = 1080, zoom = null, view = null, infoLines = null, infoShow = true, nhkMini = false } = {}) {
    // Carte de vigilance d'un phénomène (Météo-France ou alerte météo M-Alert) : style journal télévisé.
    // La mini-carte OBS garde le rendu NHK des départements en alerte, sans panneau Vigilance.
    if (isVigilanceMap(alert) && !nhkMini) return drawVigilanceMap(canvas, alert, { width, height, zoom, view, infoLines, infoShow });
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const W = width; const H = height;
    ctx.clearRect(0, 0, W, H);
    // Fond opaque (comme la NHK) : la carte masque tout ce qu'il y a derrière.
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#1c3fa8'); bg.addColorStop(1, '#16328c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const { deps, coasts } = geoData();
    // Tsunami, ou vagues-submersion / forte houle (mêmes côtes, couleurs des niveaux météo).
    const surge = Boolean(alert && alert.category !== 'tsunami');
    const byDeps = Boolean(alert) && (!isCoastal(alert) || alert.vigOnly);
    const fillLevel = (lv) => (surge ? levelFill(lv) : tsuFill(lv));
    const names = surge ? { 5: 'Majeure', 4: 'Rouge', 3: 'Orange', 2: 'Jaune' } : TSU_NAMES;
    // Métropole (et Corse) : à gauche ; encart Nouvelle-Calédonie en bas à gauche.
    const { box, zoomed, mapX, legendW, inset, levels } = coastFrame(alert, { width, height, zoom, view });
    const nc = Boolean(levels['988']);
    const P = projector(box, mapX, H * 0.04, W - legendW - mapX - W * 0.03, H * 0.92);
    // Carte zoomée : rien ne déborde sur la légende.
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W - legendW, H); ctx.clip();
    const PN = projector([-22.9, -19.5, 163.4, 168.3], inset.x + 8, inset.y + 30, inset.w - 16, inset.h - 38);
    const draw = (code, Pr) => {
      const d = deps[code];
      if (!d) return;
      ctx.beginPath();
      for (const poly of d.polys) pathPoly(ctx, poly, Pr);
      // Alerte non côtière : départements de l'alerte à la couleur de leur niveau, qui clignotent
      // comme la carte missile de la NHK (on = false : gris comme le reste de la carte).
      ctx.fillStyle = byDeps && levels[code] && on ? fillLevel(levels[code]) || fillLevel(2) : '#b8c8e6';
      ctx.fill('evenodd');
      if (byDeps && levels[code]) { ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.stroke(); }
    };
    for (const code of Object.keys(deps)) if (code !== '988') draw(code, P);
    // Crues : rivières de Vigicrues (vert fin ; jaune, orange, rouge épais, qui clignotent).
    if (riverSections && isFloodMap(alert)) {
      const RC = { 1: cb() ? 'rgba(0,158,115,0.5)' : 'rgba(47,158,68,0.45)', 2: fillLevel(2), 3: fillLevel(3), 4: fillLevel(4) };
      for (const sec of riverSections.slice().sort((x, y) => x.level - y.level)) {
        if (sec.level >= 2 && !on) continue;
        const w = sec.level >= 2 ? Math.max(4, W / 300) : Math.max(1.2, W / 1200);
        for (const [col, lw] of sec.level >= 2 ? [['rgba(0,0,0,.6)', w + 3], [RC[sec.level], w]] : [[RC[1], w]]) {
          ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
          for (const line of sec.lines || []) {
            ctx.beginPath();
            line.forEach(([lo, la], i) => { const [x, y] = P(la, lo); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
            ctx.stroke();
          }
        }
      }
    }
    // Côtes en alerte de la métropole (encart ensuite, par-dessus).
    const strokeCoasts = (only) => {
      if (!on || byDeps) return;
      for (const [code, lv] of Object.entries(levels)) {
        if ((code === '988') !== only) continue;
        ctx.strokeStyle = fillLevel(lv) || fillLevel(2);
        ctx.lineWidth = Math.max(6, W / 220); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        const Pr = code === '988' ? PN : P;
        for (const line of coasts[code] || []) {
          ctx.beginPath();
          line.forEach(([la, lo], i) => { const [x, y] = Pr(la, lo); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
          ctx.stroke();
        }
      }
    };
    strokeCoasts(false);
    // Encart de la Nouvelle-Calédonie : masqué sur une carte zoomée, sauf si elle est en alerte (fond
    // opaque : la métropole passe dessous).
    const showInset = !zoomed || nc;
    if (zoomed && nc) { ctx.fillStyle = '#16328c'; ctx.fillRect(inset.x, inset.y, inset.w, inset.h); }
    if (showInset) {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(inset.x, inset.y); ctx.lineTo(inset.x + inset.w, inset.y); ctx.lineTo(inset.x + inset.w, inset.y + inset.h); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(H * 0.032)}px ${FONT}`; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    ctx.fillText('Nouvelle-Calédonie', inset.x + 6, inset.y + 6);
    draw('988', PN);
    // Communes de la Nouvelle-Calédonie (limites fines).
    const ncC = window.MALERT_NC_COMMUNES && window.MALERT_NC_COMMUNES.features;
    if (ncC) {
      ctx.strokeStyle = 'rgba(16,40,120,0.55)'; ctx.lineWidth = 1;
      for (const f of ncC) for (const poly of f.geometry.coordinates) {
        ctx.beginPath();
        poly[0].forEach(([lo, la], i) => { const [x, y] = PN(la, lo); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.closePath(); ctx.stroke();
      }
    }
    strokeCoasts(true);
    }
    // Mode daltonien : symbole du niveau sur chaque département concerné.
    if (cb() && alert) {
      const { deps: allDeps } = geoData();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const [code, lv] of Object.entries(levels)) {
        if (code === '988' || !allDeps[code] || !lv) continue;
        const [lat, lon] = labelPoint(allDeps[code]);
        const [gx, gy] = P(lat, lon);
        const gs = Math.max(12, Math.round(H * 0.028));
        ctx.font = `900 ${gs}px ${FONT}`; ctx.lineWidth = Math.max(2, gs / 5); ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(M.levelGlyph(lv), gx, gy); ctx.fillStyle = '#fff'; ctx.fillText(M.levelGlyph(lv), gx, gy);
      }
      for (const code of Object.keys(levels)) if (code === '988' && allDeps['988'] && zoomed) {
        const [lat, lon] = labelPoint(allDeps['988']); const [gx, gy] = PN(lat, lon);
        const gs = Math.max(10, Math.round(H * 0.024));
        ctx.font = `900 ${gs}px ${FONT}`; ctx.lineWidth = Math.max(2, gs / 5); ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(M.levelGlyph(levels['988']), gx, gy); ctx.fillStyle = '#fff'; ctx.fillText(M.levelGlyph(levels['988']), gx, gy);
      }
    }
    if (alert && alert.epicenter && !nc) {
      const [ex, ey] = P(alert.epicenter.lat, alert.epicenter.lon);
      if (ex > 0 && ex < W - legendW && ey > 0 && ey < H) {
        const r = W / 160;
        for (const [col, lw] of [['#fff', r / 2], [C.red, r / 3.2]]) {
          ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r); ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r); ctx.stroke();
        }
      }
    }
    ctx.restore();
    // Légende : bande bleue à droite, niveaux en alerte (comme les étiquettes verticales de la NHK).
    const lx = W - legendW;
    ctx.fillStyle = 'rgba(16, 44, 200, 0.85)';
    ctx.fillRect(lx, 0, legendW, H);
    const order = surge ? [5, 4, 3, 2] : [5, 4, 2];
    const shown = order.filter((l) => Object.values(levels).includes(l));
    const list = shown.length ? shown : surge ? [3] : [4, 2];
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    // Même taille pour toutes les étiquettes : celle qui tient pour la plus longue.
    let fs = Math.round(H * 0.045);
    const legendName = (l) => cue(l) + names[l];
    for (const l of list) { fs = Math.min(fs, fitText(ctx, legendName(l), legendW * 0.66, fs, 14)); }
    list.forEach((l, i) => {
      const y = H * 0.32 + i * fs * 2.6;
      ctx.fillStyle = fillLevel(l); ctx.fillRect(lx + legendW * 0.08, y - fs * 0.5, legendW * 0.14, fs);
      ctx.fillStyle = '#fff'; ctx.font = `700 ${fs}px ${FONT}`;
      ctx.fillText(legendName(l), lx + legendW * 0.27, y);
    });
    ctx.font = `700 ${Math.round(H * 0.034)}px ${FONT}`; ctx.textBaseline = 'top';
    // Source : M-Alert, vigilance Météo-France seule, ou les deux (alerte complétée par la vigilance).
    const src = alert && alert.vigOnly ? '(Météo-France)' : alert && alert.withVigilance ? '(M-Alert + Météo-France)' : '(M-Alert)';
    // Alerte au style d'un tsunami (choisi dans le sender) : son propre nom dans le titre.
    const title = surge || (alert && alert.styleOf) ? `${(M && M.alertKind ? M.alertKind(alert).name : 'Vagues-submersion')} ${src}` : `Tsunami ${src}`;
    const ts = Math.round(H * 0.034);
    ctx.font = `700 ${ts}px ${FONT}`;
    if (ctx.measureText(title).width <= legendW * 0.86) ctx.fillText(title, lx + legendW * 0.08, H * 0.08);
    else {
      // Titre long (vagues-submersion) : nom, puis la source dessous.
      const name = title.slice(0, -src.length - 1);
      fitText(ctx, name, legendW * 0.86, ts, 12);
      ctx.fillText(name, lx + legendW * 0.08, H * 0.08);
      ctx.font = `700 ${ts}px ${FONT}`;
      fitText(ctx, src, legendW * 0.86, ts, 10);
      ctx.fillText(src, lx + legendW * 0.08, H * 0.08 + ts * 1.25);
    }
    // Bandeau d'infos universel (même dessin que la carte des intensités et la carte de vigilance).
    if (infoShow) drawInfoBand(ctx, W, H, infoLines != null ? infoLines : alert && alert.infoLines);
    return canvas;
  }

  /** Lignes d'un texte coupé à la largeur maxW (mots entiers ; retours à la ligne gardés). */
  function wrap(ctx, text, maxW) {
    const out = [];
    for (const para of String(text || '').split('\n')) {
      let line = '';
      for (const w of para.split(/\s+/).filter(Boolean)) {
        const t = line ? `${line} ${w}` : w;
        if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
      }
      out.push(line);
    }
    return out;
  }

  /**
   * Carte « Information(s) M-Alert » (670 × 330 par défaut) : titre rouge, texte blanc sur fond
   * bleu. Pour une alerte annulée (fausse alerte) ou une notification de M-Alert.
   * info : { lines: ['…'] } ou { title, body } (notification) ; cancelled : alerte annulée.
   */
  function drawInfo(canvas, info, { width = 670, height = 330 } = {}) {
    canvas.width = width; canvas.height = height;
    const W = width; const H = height;
    const ctx = canvas.getContext('2d');
    const pad = Math.max(2, Math.round(H * 0.008));
    ctx.fillStyle = C.frame; ctx.fillRect(0, 0, W, H);
    const headH = Math.round(H * 0.15);
    ctx.fillStyle = '#ff0000'; ctx.fillRect(pad, pad, W - 2 * pad, headH);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitText(ctx, 'Information(s) M-Alert', W - 4 * pad, Math.round(headH * 0.7), 10, '400');
    ctx.fillText('Information(s) M-Alert', W / 2, pad + headH / 2 + 1);
    const by = pad * 2 + headH;
    ctx.fillStyle = '#3a73c4'; ctx.fillRect(pad, by, W - 2 * pad, H - by - pad);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = '#fff';
    const inner = Math.round(H * 0.035);
    const maxW = W - 2 * pad - 2 * inner;
    const areaH = H - by - pad - 2 * inner;
    const paras = info.lines || [info.title, info.body].filter(Boolean);
    // Taille la plus grande qui fait tout tenir (titre de la notification en gras).
    for (let size = Math.round(H * 0.105); size >= 9; size -= 1) {
      const lh = size * 1.25;
      const rows = [];
      paras.forEach((p, i) => {
        ctx.font = `${!info.lines && i === 0 ? 700 : 400} ${size}px ${FONT}`;
        for (const l of wrap(ctx, p, maxW)) rows.push({ l, bold: !info.lines && i === 0 });
      });
      if (rows.length * lh <= areaH || size === 9) {
        rows.slice(0, Math.floor(areaH / lh)).forEach((r, i) => {
          ctx.font = `${r.bold ? 700 : 400} ${size}px ${FONT}`;
          ctx.fillText(r.l, pad + inner, by + inner + i * lh);
        });
        break;
      }
    }
    return canvas;
  }

  /** Texte de la carte d'information d'une alerte annulée (fausse alerte). */
  function cancelledInfo(alert) {
    const lines = ['L\'alerte précédente a été annulée.', 'Aucun danger est attendu.'];
    if (alert && alert.title) lines.push(`(${alert.title})`);
    return { lines };
  }

  /** Image PNG (Blob) d'un bandeau, pour l'enregistrer. */
  function bannerBlob(alert, opts) {
    const canvas = document.createElement('canvas');
    // Alerte annulée (fausse alerte) : carte « Information(s) M-Alert ».
    if (alert && alert.voided) drawInfo(canvas, cancelledInfo(alert), opts);
    else drawBanner(canvas, alert, opts);
    return new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  }


  // --- Texte d'informations (en haut de l'écran réduit, comme la NHK) ---

  /** Le point est-il dans un département (à terre) ? */
  function onLand(lat, lon) {
    for (const d of Object.values(geoData().deps)) {
      const [s0, n0, w0, e0] = d.box;
      if (lat < s0 || lat > n0 || lon < w0 || lon > e0) continue;
      for (const p of d.polys) {
        const ring = p[0];
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
          if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) return true;
      }
    }
    return false;
  }

  /** Distance (km) entre un point et le département (son point le plus proche, ou dedans : 0). */
  function deptKm(code, lat, lon) {
    const d = geoData().deps[code];
    if (!d) return null;
    const [s, n, w, e] = d.box;
    if (lat >= s && lat <= n && lon >= w && lon <= e) {
      let inside = false;
      for (const p of d.polys) {
        const ring = p[0];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
          if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
        }
      }
      if (inside) return 0;
    }
    let best = Infinity;
    const k = Math.cos((lat * Math.PI) / 180);
    for (const p of d.polys) for (const ring of p) for (const [lo, la] of ring) {
      const dx = (lo - lon) * 111.32 * k; const dy = (la - lat) * 110.57;
      best = Math.min(best, dx * dx + dy * dy);
    }
    return Math.sqrt(best);
  }

  const frNum = (x, d = 1) => Number(x).toLocaleString('fr-FR', { maximumFractionDigits: d });
  const hourOf = (iso) => {
    if (!iso) return '';
    const t = M && M.formatTime ? M.formatTime(new Date(iso).toISOString()) : new Date(iso).toTimeString().slice(0, 5);
    return t.replace(':', 'h');
  };
  const listOf = (items, max = 6) => items.slice(0, max).join(' · ') + (items.length > max ? ' …' : '');

  /** Intensités par département (les plus fortes d'abord) : corrigées par M-Alert ou calculées. */
  function quakeIntensities(a) {
    const order = (M && M.SHINDO_ORDER) || ['1', '2', '3', '4', '5-', '5+', '6-', '6+', '7'];
    const out = [];
    for (const code of a.departments || []) {
      let sh = a.intensities && a.intensities[code];
      if (!sh && a.epicenter && typeof a.magnitude === 'number' && M && M.estimateIntensity) {
        const km = deptKm(code, a.epicenter.lat, a.epicenter.lon);
        if (km !== null) sh = M.toShindo(M.estimateIntensity(a.magnitude, Number(a.depth) || 10, km));
      }
      if (sh) out.push([code, sh]);
    }
    return out.sort((x, y) => order.indexOf(y[1]) - order.indexOf(x[1]));
  }

  /**
   * Deux lignes d'informations sur l'alerte : ce qui s'est passé, puis les mesures (intensités d'un
   * séisme, hauteurs et arrivées d'un tsunami, rafales, pluie et crues, vagues…).
   */
  function infoLines(a) {
    if (!a) return [];
    const at = hourOf(a.originTime || a.createdAt);
    const where = (a.departments || []).includes('ALL') ? 'France entière' : '';
    if (a.category === 'seisme') {
      const head = [`Séisme vers ${at}`];
      if (typeof a.magnitude === 'number') head.push(`magnitude ${frNum(a.magnitude)}`);
      if (typeof a.depth === 'number') head.push(`profondeur ${frNum(a.depth, 0)} km`);
      if (maxShindo(a)) head.push(`intensité max ${maxShindo(a)}`);
      const ints = quakeIntensities(a).map(([c, sh]) => `${shortName(c)} ${sh}`);
      return [head.join(' — '), ints.length ? `Intensités : ${listOf(ints)}` : (a.title || '')];
    }
    if (a.category === 'tsunami' && Array.isArray(a.tsunamiTable) && a.tsunamiTable.length) {
      const rows = a.tsunamiTable.slice().sort((x, y) => (y.level - x.level) || ((y.height || 0) - (x.height || 0)));
      const items = rows.map((r) => {
        const h = typeof r.height === 'number' ? ` ${r.heightEstimated ? '≈' : ''}${M.heightText(r.height)}` : '';
        const t = r.arrival === 'arrived' ? ' (arrivé)' : r.arrival === 'imminent' ? ' (imminent)' : r.arrival ? ` (${hourOf(r.arrival)})` : '';
        return `${shortName(r.department)}${h}${t}`;
      });
      return [a.title || `Tsunami — ${at}`, `Vagues : ${listOf(items, 4)}`];
    }
    const t = a.forecastTable;
    if (t && Array.isArray(t.rows) && t.rows.length) {
      const deps = new Set(a.departments || []);
      const rows = t.rows.filter((r) => deps.has('ALL') || deps.has(r.department));
      const wind = t.kind === 'vent' || t.kind === 'tempete';
      const flood = t.kind === 'inondation';
      const val = (r) => (wind ? Math.max(r.gust || 0, r.gustCoast || 0) : flood ? Math.max(r.rain24 || 0, (r.river || 0) * 50) : r.hs || r.wind || 0);
      const items = rows.slice().sort((x, y) => (y.level - x.level) || (val(y) - val(x))).map((r) => {
        let v = '';
        if (wind) v = `${Math.max(r.gust || 0, r.gustCoast || 0)} km/h`;
        else if (flood) v = [r.rain24 >= 1 ? `${Math.round(r.rain24)} mm` : '', r.river ? `rivière ×${frNum(r.river)}` : ''].filter(Boolean).join(', ');
        else v = r.hs > 0 ? `${frNum(r.hs)} m` : typeof r.wind === 'number' ? `vent ${r.wind} km/h` : '';
        return `${shortName(r.department)} ${v}`.trim();
      });
      const label = wind ? 'Rafales' : flood ? 'Pluie en 24 h' : 'Vagues';
      return [a.title || '', `${label} : ${listOf(items, 4)}`];
    }
    // Autres alertes : titre, puis mesures connues ou description.
    const extra = [];
    if (typeof a.windKmh === 'number') extra.push(`vent attendu ${a.windKmh} km/h`);
    if (typeof a.waveHeight === 'number') extra.push(`vagues jusqu'à ${M.heightText(a.waveHeight)}`);
    if (M && M.pollutionSummary && M.pollutionSummary(a)) extra.push(M.pollutionSummary(a));
    const second = extra.length ? extra.join(' — ') : (a.description || where || '').replace(/\s+/g, ' ');
    return [a.title || headerOf(a), second];
  }


  /**
   * Informations complètes de l'alerte, pour le texte en pages du haut de l'écran (rien n'est coupé) :
   * { head: [lignes], lists: [{ label, items }], text, closing }.
   */
  function infoParts(a) {
    if (!a) return null;
    const at = hourOf(a.originTime || a.createdAt);
    const out = { head: [], lists: [], text: '', closing: '' };
    const deps = (a.departments || []).filter((d) => d !== 'ALL');
    const meteo = (a.category || 'meteo') === 'meteo';
    out.closing = meteo ? 'Restez informés sur M-Alert et Météo-France' : 'Restez informés sur M-Alert';
    if (a.category === 'seisme') {
      const head = [`Séisme vers ${at}`];
      if (typeof a.magnitude === 'number') head.push(`magnitude ${frNum(a.magnitude)}`);
      if (typeof a.depth === 'number') head.push(`profondeur ${frNum(a.depth, 0)} km`);
      if (maxShindo(a)) head.push(`intensité max ${maxShindo(a)}`);
      out.head.push(head.join(' — '));
      // Épicentre en mer : risque de tsunami.
      if (a.epicenter && !onLand(a.epicenter.lat, a.epicenter.lon)) out.head.push('Épicentre en mer : évitez les bords de mer, risque de tsunami');
      if (a.title) out.head.push(a.title);
      const ints = quakeIntensities(a).map(([c, sh]) => `${shortName(c)} ${sh}`);
      if (ints.length) out.lists.push({ label: 'Intensités', items: ints });
    } else if (a.category === 'missile') {
      // Comme les messages J-Alert : « Missile lancé. Missile lancé. » puis la consigne.
      out.head.push('Missile lancé. Missile lancé.');
      if (a.title) out.head.push(a.title);
      out.head.push('Abritez-vous immédiatement dans un bâtiment solide ou en sous-sol');
      if ((a.departments || []).includes('ALL')) out.lists.push({ label: 'Lieux', items: ['France entière'] });
      else if (deps.length) out.lists.push({ label: deps.length > 1 ? 'Départements' : 'Département', items: deps.map(shortName) });
      out.closing = 'Restez à l\'abri et informés sur M-Alert';
    } else if (a.category === 'tsunami' && Array.isArray(a.tsunamiTable) && a.tsunamiTable.length) {
      out.head.push(a.title || `Tsunami — ${at}`);
      const rows = a.tsunamiTable.slice().sort((x, y) => (y.level - x.level) || ((y.height || 0) - (x.height || 0)));
      out.lists.push({ label: 'Vagues', items: rows.map((r) => {
        const h = typeof r.height === 'number' ? ` ${r.heightEstimated ? '≈' : ''}${M.heightText(r.height)}` : '';
        const t = r.arrival === 'arrived' ? ' (arrivé)' : r.arrival === 'imminent' ? ' (imminent)' : r.arrival ? ` (${hourOf(r.arrival)})` : '';
        return `${shortName(r.department)}${h}${t}`;
      }) });
    } else if (a.forecastTable && Array.isArray(a.forecastTable.rows) && a.forecastTable.rows.length) {
      const t = a.forecastTable;
      const set = new Set(a.departments || []);
      const rows = t.rows.filter((r) => set.has('ALL') || set.has(r.department));
      const wind = t.kind === 'vent' || t.kind === 'tempete';
      const flood = t.kind === 'inondation';
      const val = (r) => (wind ? Math.max(r.gust || 0, r.gustCoast || 0) : flood ? Math.max(r.rain24 || 0, (r.river || 0) * 50) : r.hs || r.wind || 0);
      out.head.push(a.title || headerOf(a));
      out.lists.push({ label: wind ? 'Rafales' : flood ? 'Pluie en 24 h' : 'Vagues', items: rows.slice().sort((x, y) => (y.level - x.level) || (val(y) - val(x))).map((r) => {
        let v = '';
        if (wind) v = `${Math.max(r.gust || 0, r.gustCoast || 0)} km/h`;
        else if (flood) v = [r.rain24 >= 1 ? `${Math.round(r.rain24)} mm` : '', r.river ? `rivière ×${frNum(r.river)}` : ''].filter(Boolean).join(', ');
        else v = r.hs > 0 ? `${frNum(r.hs)} m` : typeof r.wind === 'number' ? `vent ${r.wind} km/h` : '';
        return `${shortName(r.department)} ${v}`.trim();
      }) });
    } else {
      out.head.push(a.title || headerOf(a));
      const extra = [];
      if (typeof a.windKmh === 'number') extra.push(`vent attendu ${a.windKmh} km/h`);
      if (typeof a.waveHeight === 'number') extra.push(`vagues jusqu'à ${M.heightText(a.waveHeight)}`);
      if (M && M.pollutionSummary && M.pollutionSummary(a)) extra.push(M.pollutionSummary(a));
      if (extra.length) out.head.push(extra.join(' — '));
      if ((a.departments || []).includes('ALL')) out.lists.push({ label: 'Lieux', items: ['France entière'] });
      else if (deps.length) out.lists.push({ label: deps.length > 1 ? 'Départements' : 'Département', items: deps.map(shortName) });
    }
    out.text = String(a.description || '').replace(/\s+/g, ' ').trim();
    return out;
  }


  /**
   * Carte des zones visées (alerte missile, comme la carte « 対象地域 » de la NHK) : métropole et
   * Corse en gris clair, départements visés en jaune, fond transparent ; encart de la
   * Nouvelle-Calédonie seulement si elle est visée.
   */
  // Carte des zones (missile). color : couleur des zones (celle du niveau). layers : plusieurs alertes
  // [{ departments, color }], du niveau le plus bas au plus haut (le plus haut l'emporte sur un même
  // département). blinkOn = false : zones en gris, pour le clignotement comme à la NHK.
  function drawZonesMap(canvas, alert, { width = 640, height = 600, blinkOn = true, color = '#f5e100', layers = null } = {}) {
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const W = width; const H = height;
    ctx.clearRect(0, 0, W, H);
    const { deps } = geoData();
    const colorOf = {};
    for (const l of layers || [{ departments: (alert && alert.departments) || [], color }]) {
      const codes = (l.departments || []).includes('ALL') ? Object.keys(deps) : l.departments || [];
      for (const c of codes) colorOf[c] = l.color;
    }
    const nc = Boolean(colorOf['988']);
    // Mode daltonien : niveau de chaque département (pour le symbole non coloré).
    const levelOf = {};
    for (const l of layers || []) {
      if (!l || l.level == null) continue;
      for (const c of (l.departments || []).includes('ALL') ? Object.keys(deps) : l.departments || []) levelOf[c] = l.level;
    }
    const P = projector([41.2, 51.2, -5.4, 9.8], W * 0.04, H * 0.03, W * 0.92, H * (nc ? 0.7 : 0.94));
    const draw = (code, Pr) => {
      const d = deps[code];
      if (!d) return;
      ctx.beginPath();
      for (const poly of d.polys) pathPoly(ctx, poly, Pr);
      ctx.fillStyle = colorOf[code] && blinkOn ? colorOf[code] : '#d6d9df';
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(40,40,40,.55)'; ctx.lineWidth = Math.max(1, W / 500); ctx.stroke();
      if (cb() && blinkOn && levelOf[code] && Number(levelOf[code]) >= 2) {
        const [lat, lon] = labelPoint(d);
        const [gx, gy] = Pr(lat, lon);
        const gs = Math.max(10, Math.round(W / 32));
        ctx.font = `900 ${gs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, gs / 5); ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(M.levelGlyph(levelOf[code]), gx, gy);
        ctx.fillStyle = '#fff'; ctx.fillText(M.levelGlyph(levelOf[code]), gx, gy);
      }
    };
    for (const code of Object.keys(deps)) if (code !== '988') draw(code, P);
    if (nc) {
      const ix = W * 0.04; const iy = H * 0.74; const iw = W * 0.42; const ih = H * 0.24;
      ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(ix, iy); ctx.lineTo(ix + iw, iy); ctx.lineTo(ix + iw, iy + ih); ctx.stroke();
      draw('988', projector([-22.9, -19.5, 163.4, 168.3], ix + 6, iy + 6, iw - 12, ih - 12));
    }
    return canvas;
  }

  // --- Carte des intensités (comme la NHK) ---

  // Couleurs des intensités sur la carte, comme à la NHK : [fond, texte, bord].
  const NHK_SHINDO = {
    1: ['#f2f4f8', '#333', '#7d8590'], 2: ['#a9d6ff', '#0d2a4a', '#4b7fb0'], 3: ['#fbf3a0', '#1b1b1b', '#9a8a2a'],
    4: ['#f5a04b', '#1b1b1b', '#9a5410'], '5-': ['#c62020', '#fff', '#5c0b0b'], '5+': ['#a61414', '#fff', '#4a0606'],
    '6-': ['#f6c3d3', '#a00d2a', '#a00d2a'], '6+': ['#f39bb8', '#7d0018', '#7d0018'], 7: ['#8c0a12', '#fff', '#ffd200'],
  };
  const ORDER = ['0', '1', '2', '3', '4', '5-', '5+', '6-', '6+', '7'];

  /** Point où écrire dans un département : centre de son plus grand morceau. */
  function labelPoint(d) {
    let best = null; let bestA = 0;
    for (const p of d.polys) {
      const ring = p[0];
      let a = 0; let cx = 0; let cy = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f;
      }
      if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = [cy / (3 * a), cx / (3 * a)]; }
    }
    return best || [(d.box[0] + d.box[1]) / 2, (d.box[2] + d.box[3]) / 2];
  }

  /** Intensité de chaque département (corrigée par M-Alert, sinon calculée), 1 et plus. */
  function allIntensities(a) {
    const { deps } = geoData();
    const out = {};
    for (const code of Object.keys(deps)) {
      let sh = a.intensities && a.intensities[code];
      if (!sh && a.epicenter && typeof a.magnitude === 'number' && M && M.estimateIntensity) {
        const km = deptKm(code, a.epicenter.lat, a.epicenter.lon);
        if (km !== null && km < 900) sh = M.toShindo(M.estimateIntensity(a.magnitude, Number(a.depth) || 10, km));
      }
      if (sh && ORDER.indexOf(String(sh)) >= 1) out[code] = String(sh);
    }
    return out;
  }

  /**
   * Intensité maximale d'un séisme : la plus forte des intensités affichées (corrigées à la main, PLUM,
   * ou calculées par département), sinon l'intensité max de l'alerte. Suit les intensités quand elles
   * changent (avant : l'intensité estimée à l'épicentre restait affichée).
   */
  function maxShindo(a) {
    if (!a) return null;
    let best = null;
    try {
      for (const sh of Object.values(allIntensities(a))) if (!best || ORDER.indexOf(sh) > ORDER.indexOf(best)) best = sh;
    } catch (_) { /* contours pas encore chargés */ }
    return best || (a.shindo != null && a.shindo !== '' ? String(a.shindo) : null);
  }

  /** Case d'intensité : chiffre, et « − » / « + » en exposant (5⁻, 6⁺). */
  function shindoBadge(ctx, x, y, size, sh) {
    const [bg, fg, border] = NHK_SHINDO[sh] || NHK_SHINDO[1];
    const h = size / 2;
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x - h + size * 0.06, y - h + size * 0.06, size, size);
    ctx.fillStyle = bg; ctx.fillRect(x - h, y - h, size, size);
    ctx.strokeStyle = border; ctx.lineWidth = Math.max(1.5, size * (sh === '7' ? 0.1 : 0.06)); ctx.strokeRect(x - h, y - h, size, size);
    const num = String(sh)[0];
    const sign = String(sh)[1] || '';
    ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(size * 0.78)}px "Noto Sans", "Segoe UI", Arial, sans-serif`;
    ctx.fillText(num, x - (sign ? size * 0.1 : 0), y + size * 0.04);
    if (sign) {
      ctx.font = `800 ${Math.round(size * 0.46)}px "Noto Sans", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(sign === '-' ? '−' : '+', x + size * 0.28, y - size * 0.22);
    }
  }

  /**
   * Carte des intensités d'un séisme (comme la NHK) : mer bleue, terre, intensité de chaque
   * département dans sa case, épicentre ✕, encart « Intensité max » et heure du séisme.
   */
  /**
   * Vue par défaut de la carte des intensités : { lat, lon, span } (centre, et demi-hauteur en
   * degrés de latitude), autour des départements d'intensité 3 et plus et de l'épicentre.
   */
  function shindoView(a, { mini = false } = {}) {
    const ints = allIntensities(a);
    const codes = Object.keys(ints);
    // Les plus fortes : 3 et plus, à deux crans au plus de l'intensité maximale.
    const top = Math.max(0, ...codes.map((c) => ORDER.indexOf(ints[c])));
    const strong = codes.filter((c) => ORDER.indexOf(ints[c]) >= Math.max(3, top - 2));
    const box = focusBox((strong.length ? strong : codes).filter((c) => c !== '988'), a.epicenter || null, mini ? 2.6 : 3.2);
    return { lat: (box[0] + box[1]) / 2, lon: (box[2] + box[3]) / 2, span: (box[1] - box[0]) / 2 };
  }

  /**
   * view : { lat, lon, span } choisie dans M-Alert-sender (carte déplacée ou zoomée) ; sinon la vue
   * par défaut.
   */
  // final : « Rapport final » affiché : terre brune (comme la NHK), sinon verte (premières informations).
  // epicenter = false : croix de l'épicentre masquée.
  // magnitude = false : magnitude masquée (case « M5.7 » à côté de l'heure).
  // infoLines : habillage BFMTV en bas (nom, travail, titre rouge, description), quatre champs fixes ;
  // infoShow = false : bandeau masqué (bouton afficher / masquer du sender).
  function drawShindoMap(canvas, a, { width = 1920, height = 1080, mini = false, view = null, final = false, epicenter = true, magnitude = true, infoLines = null, infoShow = true } = {}) {
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const W = width; const H = height;
    const { deps } = geoData();
    const ints = allIntensities(a);
    const codes = Object.keys(ints);
    const v = view && Number.isFinite(view.lat) && Number.isFinite(view.lon) && view.span > 0 ? view : shindoView(a, { mini });
    const kk = Math.cos((v.lat * Math.PI) / 180);
    // Zone aux proportions de l'image (sinon les départements des côtés manquent).
    const halfLon = (v.span * (W / H)) / kk;
    const box = [v.lat - v.span, v.lat + v.span, v.lon - halfLon, v.lon + halfLon];
    const P = projector(box, 0, 0, W, H);
    const sea = ctx.createLinearGradient(0, 0, W, H);
    sea.addColorStop(0, '#1d40c0'); sea.addColorStop(1, '#1638a8');
    ctx.fillStyle = sea; ctx.fillRect(0, 0, W, H);
    const visible = (d) => !(d.box[1] < box[0] || d.box[0] > box[1] || d.box[3] < box[2] || d.box[2] > box[3]);
    const shown = Object.entries(deps).filter(([c, d]) => c !== '988' && visible(d));
    for (const [, d] of shown) {
      ctx.beginPath();
      for (const poly of d.polys) pathPoly(ctx, poly, P);
      ctx.fillStyle = final ? '#9b7a5a' : '#5f8f74'; ctx.fill('evenodd');
      ctx.strokeStyle = final ? '#4a3a2c' : '#2f4a3c'; ctx.lineWidth = Math.max(1, W / 900); ctx.stroke();
    }
    // Épicentre (affichable ou masquable).
    if (a.epicenter && epicenter) {
      const [ex, ey] = P(a.epicenter.lat, a.epicenter.lon);
      const r = Math.max(8, H / 34);
      ctx.lineCap = 'round';
      for (const [col, lw] of [['#ffd400', r / 1.7], ['#d01010', r / 3]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r); ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r); ctx.stroke();
      }
    }
    // Intensités : les plus fortes dessinées en dernier (au-dessus).
    const size = Math.round(H * (mini ? 0.07 : 0.054));
    const list = shown.filter(([c]) => ints[c]).sort(([x], [y]) => ORDER.indexOf(ints[x]) - ORDER.indexOf(ints[y]));
    for (const [c, d] of list) {
      const [la, lo] = labelPoint(d);
      const [x, y] = P(la, lo);
      if (x < size / 2 || y < size / 2 || x > W - size / 2 || y > H - size / 2) continue;
      shindoBadge(ctx, x, y, size, ints[c]);
    }
    // Encart « Intensité max » et heure, en haut à gauche.
    // La plus forte des intensités affichées (elle suit leurs changements), sinon celle de l'alerte.
    const top = codes.slice().sort((x, y) => ORDER.indexOf(ints[y]) - ORDER.indexOf(ints[x])).map((c) => ints[c])[0];
    const max = top && NHK_SHINDO[top] ? top : a.shindo && NHK_SHINDO[a.shindo] ? String(a.shindo) : null;
    const pad = H * 0.025;
    const bw = W * (mini ? 0.22 : 0.15); const bh = H * (mini ? 0.17 : 0.13);
    if (max) {
      const [bg, fg] = NHK_SHINDO[max];
      ctx.fillStyle = ['6-', '6+'].includes(max) ? '#f6c3d3' : max === '7' ? '#c41a1a' : bg; ctx.fillRect(pad, pad, bw, bh);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, H / 300); ctx.strokeRect(pad, pad, bw, bh);
      const tc = ['6-', '6+'].includes(max) ? '#b00020' : max === '7' ? '#fff' : fg;
      ctx.fillStyle = tc; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.round(bh * 0.22)}px "Noto Sans", "Segoe UI", Arial, sans-serif`;
      ctx.fillText('Intensité max', pad + bw / 2, pad + bh * 0.22);
      ctx.font = `900 ${Math.round(bh * 0.58)}px "Noto Sans", "Segoe UI", Arial, sans-serif`;
      const label = max.length > 1 ? `${max[0]}${max[1] === '-' ? '−' : '+'}` : max;
      fitText(ctx, label, bw * 0.92, Math.round(bh * 0.58), Math.round(bh * 0.3), '900');
      ctx.fillText(label, pad + bw / 2, pad + bh * 0.64);
    }
    // Heure du séisme et magnitude, comme la NHK (« 1日16時06分ごろ | M5.7 ») : deux cases côte à côte
    // sur un bandeau bleu, l'heure en blanc, la magnitude en jaune (« M » plus petit).
    const t = new Date(a.originTime || a.createdAt || Date.now());
    const day = t.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: (M && M.timeZone && M.timeZone()) || undefined });
    const when = `Le ${day} vers ${hourOf(t.toISOString())}`;
    // Magnitude « M5.7 » en un seul texte (comme la NHK et le reste de M-Alert), jaune plein.
    const mag = magnitude && typeof a.magnitude === 'number' && Number.isFinite(a.magnitude) ? `M${a.magnitude.toFixed(1)}` : '';
    const tx = pad + (max ? bw + pad * 0.6 : 0); const th = bh * 0.42;
    const FONTS = '"Noto Sans", "Segoe UI", Arial, sans-serif';
    const fs = Math.round(th * 0.62);
    const mfs = Math.round(th * 0.7);
    ctx.font = `700 ${fs}px ${FONTS}`;
    const ww = ctx.measureText(when).width + th * 0.9;
    ctx.font = `900 ${mfs}px ${FONTS}`;
    const mw = mag ? ctx.measureText(mag).width + th * 0.9 : 0;
    const total = Math.min(W - tx - pad, ww + mw);
    const cellW = mag ? Math.max(0, total - mw) : total;
    // Style plat : couleur unie, sans dégradé ni ombre.
    ctx.fillStyle = '#2f4fb8'; ctx.fillRect(tx, pad, total, th);
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = Math.max(1.5, H / 500);
    ctx.strokeRect(tx, pad, cellW, th);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = `700 ${fs}px ${FONTS}`;
    ctx.fillText(when, tx + th * 0.45, pad + th / 2 + 1, cellW - th * 0.9);
    if (mag) {
      const mx = tx + cellW;
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.strokeRect(mx, pad, total - cellW, th);
      ctx.font = `900 ${mfs}px ${FONTS}`;
      ctx.textAlign = 'center';
      const cx = mx + (total - cellW) / 2; const cy = pad + th / 2 + 1;
      ctx.fillStyle = '#ffe600';
      ctx.fillText(mag, cx, cy, total - cellW - th * 0.5);
      ctx.textAlign = 'left';
    }
    // Habillage BFMTV en bas de la carte des intensités (même style que la carte de vigilance).
    if (infoShow) drawInfoBand(ctx, W, H, infoLines);
    return canvas;
  }

  // ---------- Bandeau de consigne (comme le « 津波にげて » de la NHK), pour tous les types d'alerte ----------
  // [texte principal, ligne du dessus] en français, anglais, allemand et espagnol.
  const EVAC = {
    tsunami: { fr: ['TSUNAMI : ÉVACUEZ !', 'Rejoignez immédiatement un lieu en hauteur'], en: ['TSUNAMI! EVACUATE!', 'Move to high ground immediately'], de: ['TSUNAMI! EVAKUIEREN!', 'Sofort höher gelegenes Gelände aufsuchen'], es: ['¡TSUNAMI! ¡EVACUEN!', 'Diríjase de inmediato a un lugar elevado'] },
    seisme: { fr: ['SÉISME : PROTÉGEZ-VOUS !', 'Sous un meuble solide, protégez votre tête'], en: ['EARTHQUAKE! TAKE COVER!', 'Get under sturdy furniture, protect your head'], de: ['ERDBEBEN! SCHÜTZEN SIE SICH!', 'Unter stabile Möbel, Kopf schützen'], es: ['¡TERREMOTO! ¡PROTÉJASE!', 'Bajo un mueble sólido, protéjase la cabeza'] },
    flood: { fr: ['INONDATION : ÉVACUEZ !', 'Montez à l\'étage, ne prenez pas la route'], en: ['FLOOD! EVACUATE!', 'Go upstairs, do not drive through water'], de: ['ÜBERSCHWEMMUNG! EVAKUIEREN!', 'Nach oben gehen, nicht durchs Wasser fahren'], es: ['¡INUNDACIÓN! ¡EVACUEN!', 'Suba a un piso alto, no circule por el agua'] },
    crue: { fr: ['CRUE : ÉLOIGNEZ-VOUS !', 'Éloignez-vous des cours d\'eau'], en: ['RIVER FLOOD! MOVE AWAY!', 'Stay away from rivers and streams'], de: ['HOCHWASSER! ABSTAND HALTEN!', 'Von Flüssen und Bächen fernhalten'], es: ['¡CRECIDA! ¡ALÉJESE!', 'Aléjese de los ríos y arroyos'] },
    surge: { fr: ['SUBMERSION : ÉVACUEZ !', 'Éloignez-vous du littoral'], en: ['STORM SURGE! EVACUATE!', 'Move away from the coast'], de: ['STURMFLUT! EVAKUIEREN!', 'Halten Sie sich von der Küste fern'], es: ['¡MAREJADA! ¡EVACUEN!', 'Aléjese de la costa'] },
    houle: { fr: ['FORTE HOULE : DANGER !', 'Ne vous approchez pas du bord de mer'], en: ['HEAVY SWELL! DANGER!', 'Stay away from the shoreline'], de: ['STARKE DÜNUNG! GEFAHR!', 'Vom Ufer fernbleiben'], es: ['¡MAR DE FONDO! ¡PELIGRO!', 'No se acerque a la orilla'] },
    fire: { fr: ['INCENDIE : ÉVACUEZ !', 'Suivez les consignes des pompiers'], en: ['FIRE! EVACUATE!', 'Follow firefighters\' instructions'], de: ['FEUER! EVAKUIEREN!', 'Folgen Sie den Anweisungen der Feuerwehr'], es: ['¡INCENDIO! ¡EVACUEN!', 'Siga las instrucciones de los bomberos'] },
    tornade: { fr: ['TORNADE : À L\'ABRI !', 'Au plus bas, dans une pièce sans fenêtre'], en: ['TORNADO! TAKE COVER NOW!', 'Lowest floor, in a room without windows'], de: ['TORNADO! SOFORT SCHUTZ SUCHEN!', 'Unterstes Stockwerk, Raum ohne Fenster'], es: ['¡TORNADO! ¡REFÚGIESE YA!', 'En la planta más baja, sin ventanas'] },
    tempete: { fr: ['TEMPÊTE : RESTEZ À L\'ABRI !', 'Ne sortez pas, éloignez-vous des arbres'], en: ['STORM! STAY INDOORS!', 'Do not go out, keep away from trees'], de: ['ORKAN! DRINNEN BLEIBEN!', 'Nicht hinausgehen, Abstand zu Bäumen'], es: ['¡TEMPORAL! ¡QUÉDESE DENTRO!', 'No salga, aléjese de los árboles'] },
    vent: { fr: ['VENT VIOLENT : ABRITEZ-VOUS !', 'Limitez vos déplacements, évitez les forêts'], en: ['SEVERE WIND! TAKE SHELTER!', 'Limit travel, avoid forests'], de: ['STURM! SCHUTZ SUCHEN!', 'Fahrten einschränken, Wälder meiden'], es: ['¡VIENTO FUERTE! ¡RESGUÁRDESE!', 'Limite sus desplazamientos, evite los bosques'] },
    orages: { fr: ['ORAGES : ABRITEZ-VOUS !', 'Évitez les arbres et les activités dehors'], en: ['THUNDERSTORMS! TAKE SHELTER!', 'Avoid trees and outdoor activities'], de: ['GEWITTER! SCHUTZ SUCHEN!', 'Bäume und Aktivitäten im Freien meiden'], es: ['¡TORMENTAS! ¡RESGUÁRDESE!', 'Evite los árboles y las actividades al aire libre'] },
    neige: { fr: ['NEIGE-VERGLAS : PRUDENCE !', 'Limitez vos déplacements'], en: ['SNOW AND ICE! CAUTION!', 'Limit your travel'], de: ['SCHNEE UND GLÄTTE! VORSICHT!', 'Fahrten einschränken'], es: ['¡NIEVE Y HIELO! ¡PRECAUCIÓN!', 'Limite sus desplazamientos'] },
    canicule: { fr: ['CANICULE : HYDRATEZ-VOUS !', 'Restez au frais, prenez des nouvelles des proches'], en: ['HEATWAVE! STAY HYDRATED!', 'Keep cool, check on vulnerable people'], de: ['HITZEWELLE! VIEL TRINKEN!', 'Kühl bleiben, nach Angehörigen sehen'], es: ['¡OLA DE CALOR! ¡HIDRÁTESE!', 'Manténgase fresco, cuide de sus allegados'] },
    froid: { fr: ['GRAND FROID : PROTÉGEZ-VOUS !', 'Couvrez-vous, signalez les sans-abri au 115'], en: ['EXTREME COLD! STAY WARM!', 'Dress warmly, help homeless people'], de: ['STRENGE KÄLTE! WARM HALTEN!', 'Warm anziehen, Obdachlosen helfen'], es: ['¡FRÍO EXTREMO! ¡ABRÍGUESE!', 'Abríguese, ayude a las personas sin hogar'] },
    avalanche: { fr: ['AVALANCHES : DANGER !', 'Restez sur les pistes balisées'], en: ['AVALANCHE DANGER!', 'Stay on marked slopes'], de: ['LAWINENGEFAHR!', 'Auf markierten Pisten bleiben'], es: ['¡PELIGRO DE ALUDES!', 'No salga de las pistas balizadas'] },
    pollution: { fr: ['POLLUTION : LIMITEZ VOS EFFORTS', 'Évitez les activités physiques intenses'], en: ['AIR POLLUTION: LIMIT EXERTION', 'Avoid intense physical activity'], de: ['LUFTVERSCHMUTZUNG: ANSTRENGUNG MEIDEN', 'Intensive körperliche Aktivität vermeiden'], es: ['CONTAMINACIÓN: EVITE ESFUERZOS', 'Evite la actividad física intensa'] },
    accident: { fr: ['ACCIDENT INDUSTRIEL : CONFINEZ-VOUS !', 'Fermez portes et fenêtres, coupez la ventilation'], en: ['INDUSTRIAL ACCIDENT! SHELTER IN PLACE!', 'Close doors and windows, turn off ventilation'], de: ['INDUSTRIEUNFALL! DRINNEN BLEIBEN!', 'Türen und Fenster schließen, Lüftung aus'], es: ['¡ACCIDENTE INDUSTRIAL! ¡CONFÍNESE!', 'Cierre puertas y ventanas, apague la ventilación'] },
    attentat: { fr: ['ATTENTAT : FUYEZ, CACHEZ-VOUS !', 'Alertez le 17 ou le 112 une fois en sécurité'], en: ['ATTACK! RUN, HIDE!', 'Call 112 once you are safe'], de: ['ANSCHLAG! FLÜCHTEN, VERSTECKEN!', 'In Sicherheit die 112 anrufen'], es: ['¡ATENTADO! ¡HUYA, ESCÓNDASE!', 'Llame al 112 cuando esté a salvo'] },
    missile: { fr: ['MISSILE : ABRITEZ-VOUS !', 'Dans un bâtiment solide, loin des fenêtres'], en: ['MISSILE! TAKE SHELTER!', 'Inside a solid building, away from windows'], de: ['RAKETE! SCHUTZ SUCHEN!', 'In einem festen Gebäude, weg von Fenstern'], es: ['¡MISIL! ¡REFÚGIESE!', 'En un edificio sólido, lejos de las ventanas'] },
    greve: { fr: ['GRÈVE : PERTURBATIONS', 'Renseignez-vous avant de partir'], en: ['STRIKE: DISRUPTIONS', 'Check before you travel'], de: ['STREIK: STÖRUNGEN', 'Vor der Fahrt informieren'], es: ['HUELGA: PERTURBACIONES', 'Infórmese antes de salir'] },
    blocus: { fr: ['BLOCUS : ÉVITEZ LE SECTEUR', 'Prévoyez un autre itinéraire'], en: ['BLOCKADE: AVOID THE AREA', 'Plan another route'], de: ['BLOCKADE: GEBIET MEIDEN', 'Andere Route planen'], es: ['BLOQUEO: EVITE LA ZONA', 'Prevea otro itinerario'] },
    generic: { fr: ['ÉVACUEZ IMMÉDIATEMENT', 'Suivez les consignes des autorités'], en: ['EVACUATE NOW', 'Follow the authorities\' instructions'], de: ['SOFORT EVAKUIEREN', 'Folgen Sie den Anweisungen der Behörden'], es: ['EVACUEN DE INMEDIATO', 'Siga las instrucciones de las autoridades'] },
  };
  // Pictogrammes dessinés pour M-Alert (rouge sur blanc, 100 × 100).
  // Bonhomme : le tronc part du centre de la tête et le cou s'y raccorde par deux congés arrondis
  // (pas d'encoche entre la tête et le tronc).
  const RUN = '<circle cx="65.25" cy="22" r="7"/><path stroke="none" d="M67.48 28.63 A2.5 2.5 0 0 0 65.94 30.13 L65.02 32.58 L58.47 30.13 L59.39 27.67 A2.5 2.5 0 0 0 59.2 25.53 L65.25 22 Z"/><path d="M65.25 22 L54 52 L66 62 L62 80 M54 52 L42 64 M60 36 L72 46 L80 42 M60 36 L46 40 L40 50" fill="none" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>';
  const LINE = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';
  const CLOUD = '<path d="M22 58 a14 14 0 0 1 4 -27 a18 18 0 0 1 34 -6 a14 14 0 0 1 14 33 Z"/>';
  const FLAKE = (cx, cy, r, w) => `<path d="M${cx} ${cy - r} V${cy + r} M${cx - r * 0.87} ${cy - r / 2} L${cx + r * 0.87} ${cy + r / 2} M${cx - r * 0.87} ${cy + r / 2} L${cx + r * 0.87} ${cy - r / 2}" ${LINE} stroke-width="${w}"/>`;
  // Thermomètre : tube arrondi en haut seulement, qui entre dans le réservoir (pas d'encoche à la jonction).
  const THERMO = '<path d="M64 18 A8 8 0 0 1 80 18 V76 H64 Z"/><circle cx="72" cy="78" r="14"/>';
  const EVAC_ICON = {
    tsunami: `<path d="M6 94 L94 30 L94 94 Z" opacity=".25"/><path d="M4 94 C10 64 30 52 44 60 C34 60 28 70 34 78 C38 84 46 82 50 94 Z"/><g transform="translate(12 -8)">${RUN}</g>`,
    seisme: `<path d="M22 52 L50 28 L78 52 V86 H22 Z" ${LINE} stroke-width="7"/><path d="M52 34 L44 52 L56 62 L48 84" ${LINE} stroke-width="5"/><path d="M6 94 H94" ${LINE} stroke-width="6"/><path d="M8 40 l7 7 M8 62 l7 -7 M92 40 l-7 7 M92 62 l-7 -7" ${LINE} stroke-width="5"/>`,
    flood: `<path d="M14 46 L50 12 L86 46 V68 H14 Z" ${LINE} stroke-width="8"/><rect x="41" y="50" width="18" height="18"/><path d="M0 83 q8 -8 16.7 0 t16.7 0 t16.7 0 t16.7 0 t16.7 0 t16.7 0 V100 H0 Z"/>`,
    crue: `<path d="M50 8 L34 30 H44 V48 H56 V30 H66 Z"/><path d="M8 62 q10 -8 21 0 t21 0 t21 0 t21 0 M8 78 q10 -8 21 0 t21 0 t21 0 t21 0 M8 94 q10 -8 21 0 t21 0 t21 0 t21 0" ${LINE} stroke-width="6"/>`,
    surge: `<path d="M72 28 V96 H96 V28 Z"/><path d="M2 96 C4 60 30 42 54 54 C42 54 36 66 42 76 C48 86 60 84 66 96 Z"/>`,
    houle: `<path d="M2 66 C10 40 34 34 46 48 C36 48 32 58 38 64 C44 70 52 66 56 60 C64 44 86 40 98 56 V96 H2 Z"/><path d="M14 24 q9 -7 18 0 t18 0" ${LINE} stroke-width="5"/>`,
    fire: '<path d="M30 94 C10 84 12 60 26 48 C26 60 32 64 34 60 C32 44 40 28 50 20 C50 36 62 44 60 62 C66 58 68 50 68 46 C80 58 80 84 62 94 C54 99 38 99 30 94 Z"/>',
    tornade: `<path d="M8 14 H92 M16 30 H82 M28 46 H70 M38 62 H62 M46 78 H56 M50 92 H52" ${LINE} stroke-width="8"/>`,
    tempete: `${CLOUD}<path d="M10 72 H62 M22 84 H80 M10 96 H50" ${LINE} stroke-width="6"/>`,
    vent: `<path d="M8 34 H58 a10 10 0 1 0 -10 -10 M8 52 H76 a10 10 0 1 1 -10 10 M8 70 H44" ${LINE} stroke-width="7"/>`,
    orages: `${CLOUD}<path d="M48 58 L36 80 H48 L42 98 L64 70 H52 L58 58 Z"/>`,
    neige: FLAKE(50, 50, 40, 7),
    canicule: `<circle cx="32" cy="34" r="13"/><path d="M32 8 V14 M32 54 V60 M6 34 H12 M52 34 H58 M14 16 l4 4 M46 48 l4 4 M14 52 l4 -4 M46 20 l4 -4" ${LINE} stroke-width="5"/>${THERMO}`,
    froid: `${FLAKE(30, 40, 22, 5)}<path stroke="none" fill-rule="evenodd" d="M63.9 64.3 V10 A2 2 0 0 1 65.9 8 H78.1 A2 2 0 0 1 80.1 10 V64.3 A17.45 16.25 0 1 1 63.9 64.3 Z M68.24 67.27 V14.4 A2.1 2.1 0 0 1 70.34 12.3 H73.66 A2.1 2.1 0 0 1 75.76 14.4 V67.27 A13.03 11.93 0 0 1 83.78 73.6 H60.22 A13.03 11.93 0 0 1 68.24 67.27 Z"/>`,
    avalanche: '<path d="M2 94 L40 26 L58 54 L68 42 L98 94 Z"/><circle cx="78" cy="26" r="7"/><circle cx="90" cy="42" r="5"/><circle cx="66" cy="14" r="4"/>',
    pollution: `${CLOUD}<circle cx="30" cy="76" r="5"/><circle cx="50" cy="84" r="5"/><circle cx="70" cy="76" r="5"/><circle cx="40" cy="94" r="4"/><circle cx="62" cy="94" r="4"/>`,
    accident: '<path d="M6 94 V54 L28 66 V54 L50 66 V30 H62 V66 L94 66 V94 Z"/><circle cx="68" cy="22" r="7"/><circle cx="82" cy="14" r="5"/>',
    attentat: `<path d="M6 16 H27 V94" ${LINE} stroke-width="6"/>${RUN}`,
    missile: `<path d="M66 6 L84 22 L50 56 L38 46 Z"/><path d="M38 46 L26 44 L36 34 Z M50 56 L52 68 L62 58 Z"/><path d="M12 94 V74 L34 60 L56 74 V94" ${LINE} stroke-width="6"/>`,
    greve: `<path d="M12 42 H28 L68 20 V80 L28 58 H12 Z"/><path d="M28 58 L34 84 H44 L40 60" /><path d="M80 36 q9 14 0 28" ${LINE} stroke-width="6"/>`,
    // Barrage K2 (instruction interministérielle sur la signalisation routière, 8e partie) : 7 bandes
    // verticales de même largeur, blanc aux deux bouts, coins arrondis (barre plus haute que le K2 pour remplir
    // la case). Pieds sous les bandes rouges.
    blocus: '<path d="M24.86 36 V86 M75.14 36 V86" fill="none" stroke-width="8" stroke-linecap="round"/><rect x="6" y="22" width="88" height="20" rx="1.6" fill="#fff" stroke-width="1.4"/><rect x="18.57" y="22" width="12.57" height="20" stroke="none"/><rect x="43.71" y="22" width="12.57" height="20" stroke="none"/><rect x="68.86" y="22" width="12.57" height="20" stroke="none"/><rect x="6" y="22" width="88" height="20" rx="1.6" fill="none" stroke-width="1.4"/>',
    generic: `${RUN}<path d="M10 76 H36 M28 68 L38 76 L28 84" ${LINE} stroke-width="7"/>`,
  };
  // Recadrage de chaque pictogramme (contour mesuré à l'écran) : centré dans la case et à la même
  // taille (le plus grand côté fait 90 % de la case).
  const EVAC_FIT = {
    tsunami: 'translate(1.67 0.65) scale(0.9783)',
    seisme: 'translate(2.12 -8.18) scale(0.9585)',
    flood: 'translate(5.45 1.75) scale(0.8902)',
    crue: 'translate(2.02 -1.92) scale(0.9605)',
    surge: 'translate(3.67 -8.69) scale(0.9474)',
    houle: 'translate(3.61 -3.13) scale(0.9288)',
    fire: 'translate(-1.99 -16.59) scale(1.1364)',
    tornade: 'translate(1.08 -1.86) scale(0.9793)',
    tempete: 'translate(0.73 -10.46) scale(1.0664)',
    vent: 'translate(0.23 4.47) scale(1.0601)',
    orages: 'translate(-2.63 -10.59) scale(1.0753)',
    neige: 'translate(-1.73 -1.73) scale(1.0357)',
    canicule: 'translate(3.45 -0.70) scale(1.0357)',
    froid: 'translate(-0.65 -3.34) scale(1.0357)',
    avalanche: 'translate(3.99 2.14) scale(0.9212)',
    pollution: 'translate(-2.51 -10.55) scale(1.0727)',
    accident: 'translate(-0.57 -2.09) scale(1.0124)',
    attentat: 'translate(3.66 -8.95) scale(1.0727)',
    missile: 'translate(4.07 -0.10) scale(0.9815)',
    greve: 'translate(-8.64 -11.36) scale(1.1858)',
    blocus: 'translate(-0.34 4) scale(1.0078)',
    generic: 'translate(-2.61 -9.63) scale(1.1704)',
  };
  const icoBody = (k) => `<g transform="${EVAC_FIT[k] || ''}">${EVAC_ICON[k]}</g>`;
  const EVAC_LANGS = ['fr', 'en', 'de', 'es'];
  const EVAC_KINDS = Object.keys(EVAC);
  /** Bandeau qui va avec une alerte (catégorie, phénomène météo). */
  function evacKindOf(a) {
    if (!a) return 'generic';
    const cat = a.category || 'meteo';
    const byCat = { tsunami: 'tsunami', seisme: 'seisme', incendie: 'fire', pollution: 'pollution', accident: 'accident', attentat: 'attentat', greve: 'greve', blocus: 'blocus', missile: 'missile' };
    if (byCat[cat]) return byCat[cat];
    const byPhen = { 1: 'vent', 2: 'flood', 3: 'orages', 4: 'crue', 5: 'neige', 6: 'canicule', 7: 'froid', 8: 'avalanche', 9: 'surge', 10: 'tornade', 11: 'fire', 12: 'flood', 14: 'tempete', 15: 'orages', 16: 'houle' };
    return byPhen[Number(a.phenomenon)] || 'generic';
  }
  /** Contenu du bandeau (kind : voir EVAC ; lang : 'fr', 'en', 'de', 'es'). */
  function evacHtml(kind, lang, { icon = '', text = null } = {}) {
    const k = EVAC[kind] ? kind : 'generic';
    const l = EVAC_LANGS.includes(lang) ? lang : 'fr';
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    // Texte écrit dans M-Alert-sender (et sa traduction), sinon celui du message choisi.
    const [main, sub] = text && text.main ? [text.main, text.sub || ''] : EVAC[k][l];
    const ico = EVAC_ICON[icon] ? icon : k;
    return `<div class="evac-txt">${sub ? `<div class="evac-sub">${esc(sub)}</div>` : ''}<div class="evac-main">${esc(main)}</div></div>`
      + (icon === 'none' ? '' : `<div class="evac-ico"><svg viewBox="0 0 100 100" fill="#d7141a" stroke="#d7141a" aria-hidden="true">${icoBody(ico)}</svg></div>`);
  }
  /** Pictogramme seul (SVG autonome, rouge, fond transparent ; carré blanc si tile). */
  function evacIconSvg(kind, { icon = '', tile = false } = {}) {
    const k = EVAC_ICON[icon] ? icon : EVAC_ICON[kind] ? kind : 'generic';
    return tile
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 120 120"><rect x="-10" y="-10" width="120" height="120" fill="#fff"/><g fill="#d7141a" stroke="#d7141a">${icoBody(k)}</g></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="#d7141a" stroke="#d7141a">${icoBody(k)}</svg>`;
  }
  /**
   * Bandeau en image PNG (fond transparent), dessiné comme dans l'incrustation OBS pour une image de
   * hauteur H (1080 : taille réelle dans OBS en 1080p). Retourne une promesse de Blob.
   */
  async function evacPng(kind, lang, { icon = '', text = null, H = 1080 } = {}) {
    const k = EVAC[kind] ? kind : 'generic';
    const l = EVAC_LANGS.includes(lang) ? lang : 'fr';
    const [main, sub] = text && text.main ? [text.main, text.sub || ''] : EVAC[k][l];
    const u = H / 100; // 1vh
    const FONT_FAMILY = '"Noto Sans", "Segoe UI", Arial, sans-serif';
    const fMain = `900 ${9 * u}px ${FONT_FAMILY}`;
    const fSub = `700 ${2.3 * u}px ${FONT_FAMILY}`;
    try { await Promise.all([document.fonts.load(fMain, main), document.fonts.load(fSub, sub || 'A')]); } catch (_) { /* polices du système */ }
    const c = document.createElement('canvas');
    let ctx = c.getContext('2d');
    const measure = (font, t, ls) => { ctx.font = font; if ('letterSpacing' in ctx) ctx.letterSpacing = `${ls}px`; return ctx.measureText(t).width; };
    const wMain = measure(fMain, main, 9 * u * 0.02);
    const wSub = sub ? measure(fSub, sub, 2.3 * u * 0.04) : 0;
    const subH = sub ? 2.3 * u * 1.25 + 0.9 * u : 0;
    const txtW = Math.max(wMain, wSub) + 2 * u;
    const txtH = 0.8 * u + subH + 9 * u * 1.2 + 0.6 * u;
    const withIcon = icon !== 'none';
    const Hb = Math.ceil(2 * 1.3 * u + txtH);
    const box = Hb - 2 * 1.3 * u - 1.8 * u; // case blanche carrée, de toute la hauteur
    const W = Math.ceil(1.6 * u + txtW + (withIcon ? 1.6 * u + box : 0) + 2.6 * u);
    c.width = W; c.height = Hb;
    ctx = c.getContext('2d');
    // Fond rouge et filet blanc intérieur (comme les ombres internes du bandeau d'OBS).
    ctx.fillStyle = '#d7141a'; ctx.fillRect(0, 0, W, Hb);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.35 * u;
    ctx.strokeRect(0.625 * u, 0.625 * u, W - 1.25 * u, Hb - 1.25 * u);
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const x0 = 1.6 * u + 1 * u;
    let y = 1.3 * u + 0.8 * u;
    const line = (font, t, size, lh, ls) => {
      ctx.font = font; if ('letterSpacing' in ctx) ctx.letterSpacing = `${ls}px`;
      const m = ctx.measureText(t);
      const asc = m.fontBoundingBoxAscent ?? size * 0.8; const desc = m.fontBoundingBoxDescent ?? size * 0.2;
      ctx.fillText(t, x0, y + (size * lh - (asc + desc)) / 2 + asc);
      y += size * lh;
    };
    if (sub) { ctx.globalAlpha = 0.95; line(fSub, sub, 2.3 * u, 1.25, 2.3 * u * 0.04); ctx.globalAlpha = 1; y += 0.9 * u; }
    line(fMain, main, 9 * u, 1.2, 9 * u * 0.02);
    if (withIcon) {
      // Case blanche carrée de toute la hauteur, comme dans OBS.
      const tx = W - 2.6 * u - box; const th = box; const ty = (Hb - th) / 2;
      ctx.fillStyle = '#fff'; ctx.fillRect(tx, ty, box, th);
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(evacIconSvg(k, { icon }))}`;
      await img.decode();
      // Pictogramme sur toute la case blanche (petite marge de 0,3).
      const isz = box * 0.95;
      ctx.drawImage(img, tx + (box - isz) / 2, ty + (th - isz) / 2, isz, isz);
    }
    return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Image impossible'))), 'image/png'));
  }
  /**
   * Bandeau placé dans une image de W × H : taille réduite s'il est trop long (96 % de la largeur au
   * plus) et position gardée dans l'image (bandeau entier visible, même déplacé vers un bord).
   * el : bandeau déjà rempli ; e : { x, y (centre, %), scale }. Retourne { scale, left, top } (px).
   */
  function evacPlace(el, W, H, e) {
    el.style.setProperty('--es', '1');
    const w = el.offsetWidth || 1; const h = el.offsetHeight || 1;
    const scale = Math.max(0.1, Math.min(Number(e.scale) || 1, (W * 0.96) / w, (H * 0.9) / h));
    const hw = (w * scale) / 2; const hh = (h * scale) / 2;
    const m = W * 0.01;
    const left = Math.max(hw + m, Math.min(W - hw - m, (W * (Number(e.x) || 50)) / 100));
    const top = Math.max(hh + m, Math.min(H - hh - m, (H * (Number(e.y) || 50)) / 100));
    return { scale, left, top };
  }
  /** Textes d'un message prêt : { main, sub } (consigne, que faire). */
  function evacText(kind, lang = 'fr') {
    const k = EVAC[kind] ? kind : 'generic';
    const [main, sub] = EVAC[k][EVAC_LANGS.includes(lang) ? lang : 'fr'];
    return { main, sub };
  }
  /** Nom français de chaque message (listes du sender). */
  const EVAC_NAMES = Object.fromEntries(Object.entries(EVAC).map(([k, v]) => [k, v.fr[0]]));

  window.MAlertBanner = { drawShindoMap, maxShindo, drawPicto, setRivers, isFloodMap, isVigilanceMap, drawVigReport, vigilancePdf, pdfFromJpegs, evacHtml, evacPng, evacIconSvg, vigLevelsOf, withVigilance, vigAlerts, vigAlert, vigMapAlert, vigMapPhenomena, evacText, evacPlace, evacKindOf, EVAC_KINDS, EVAC_LANGS, EVAC_NAMES, shindoView, allIntensities, drawBanner, drawTsunamiMap, coastView, coastLevelsOf, drawInfo, drawInfoBandCanvas, cancelledInfo, bannerBlob, headerOf, watchOf, placesOf, infoLines, infoParts, deptKm, onLand, shortName, drawZonesMap };
})();
