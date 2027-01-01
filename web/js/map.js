/* M-Alert — carte interactive des départements (Leaflet), partagée par M-alert et M-Alert-sender. */
(function () {
  'use strict';

  const M = window.MAlert;
  const { VIGILANCE, LEVELS } = M;
  const cb = () => Boolean(M.colorblind && M.colorblind());
  // Pointillés distincts par niveau en mode daltonien (repère non coloré sur les côtes et rivières).
  const CB_DASH = { 1: '1 6', 2: '3 5', 3: '7 4', 4: '12 4', 5: '14 3 3 3' };
  const dashFor = (level) => (cb() ? CB_DASH[level] || null : null);
  // Contours des départements en vraies coordonnées ([lon, lat]), pour les distances.
  let ringsCache = null;
  function deptRings() {
    if (ringsCache) return ringsCache;
    ringsCache = {};
    for (const f of (window.MALERT_DEPARTMENTS || { features: [] }).features) {
      const g = f.geometry || {};
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      ringsCache[f.properties.code] = polys.flatMap((p) => p);
    }
    return ringsCache;
  }

  // Phénomènes tracés le long des côtes : vagues-submersion, forte houle (Nouvelle-Calédonie).
  const COASTAL_PHENOMENA = new Set([9, 16]);
  // Métropole et, dans l'Atlantique à l'ouest, l'encart de la Nouvelle-Calédonie.
  const FRANCE_BOUNDS = [[41.3, -6.7], [51.1, 9.6]];

  // Nouvelle-Calédonie (988) : dessinée en encart dans le golfe de Gascogne, comme sur les cartes
  // de France avec l'outre-mer. Points du Pacifique (île, épicentres, stations) déplacés et réduits
  // (échelle K, même forme qu'en réalité) ; les distances et les calculs restent en vraies coordonnées.
  const NC = { lat0: -22.75, lon0: 163.55, lat1: -19.5, lon1: 168.3 };
  const INSET = { lat0: 43.95, lon0: -6.35 };
  const K = 0.6; // échelle de l'encart
  const LON_K = K * Math.cos(21.2 * Math.PI / 180) / Math.cos(44.9 * Math.PI / 180); // ≈ 0,79 : même forme qu'à 21° S
  const pacific = (lon) => lon > 150 || lon < -150;
  const lon360 = (lon) => (lon < 0 ? lon + 360 : lon);
  /** Coordonnées réelles -> coordonnées affichées (encart pour le Pacifique). */
  function toMap(lat, lon) {
    if (!pacific(lon)) return [lat, lon];
    return [INSET.lat0 + (lat - NC.lat0) * K, INSET.lon0 + (lon360(lon) - NC.lon0) * LON_K];
  }
  const INSET_BOX = [toMap(NC.lat0 - 0.3, NC.lon0 - 0.3), toMap(NC.lat1 + 0.3, NC.lon1 + 0.3)];
  const inInset = (lat, lon) => lat >= INSET_BOX[0][0] && lat <= INSET_BOX[1][0] && lon >= INSET_BOX[0][1] && lon <= INSET_BOX[1][1];
  /** Coordonnées affichées -> réelles (clic dans l'encart). */
  function toReal(lat, lon) {
    if (!inInset(lat, lon)) return { lat, lon };
    return { lat: NC.lat0 + (lat - INSET.lat0) / K, lon: NC.lon0 + (lon - INSET.lon0) / LON_K };
  }
  /** Point affiché, gardé dans l'encart (séisme au Vanuatu : au bord du cadre). */
  function shown(lat, lon) {
    const p = toMap(lat, lon);
    if (!pacific(lon)) return p;
    return [Math.min(INSET_BOX[1][0], Math.max(INSET_BOX[0][0], p[0])), Math.min(INSET_BOX[1][1], Math.max(INSET_BOX[0][1], p[1]))];
  }
  const insetData = (geojson) => ({
    ...geojson,
    features: (geojson.features || []).map((f) => (f.properties.code !== '988' ? f : {
      ...f,
      geometry: { ...f.geometry, coordinates: f.geometry.coordinates.map((poly) => poly.map((ring) => ring.map(([lon, lat]) => toMap(lat, lon).reverse()))) },
    })),
  });

  function create(elementId, options = {}) {
    const map = L.map(elementId, {
      zoomControl: true,
      attributionControl: true,
      minZoom: 4,
      maxZoom: 11,
      zoomSnap: 0.25,
      // Dézoom progressif : un clic sur − ou un cran de molette change le zoom par petits pas
      // (0,25 niveau, soit environ 19 % de taille en moins) au lieu de sauter d'un niveau entier.
      zoomDelta: 0.25,
      wheelPxPerZoomLevel: 300,
      preferCanvas: false,
    });
    // Netteté : avec un zoom fractionnaire (zoomSnap 0,25), un changement de vue sans glisser (zone,
    // ajustement, redimensionnement) laisse les calques SVG/canvas décalés d'une fraction de pixel :
    // le navigateur les affiche flous jusqu'au premier glisser. On les recale sur un pixel entier.
    let sharpenQueued = false;
    function sharpen() {
      if (sharpenQueued) return;
      sharpenQueued = true;
      requestAnimationFrame(() => {
        sharpenQueued = false;
        if (map._animatingZoom) return;
        map.eachLayer((l) => {
          if (!(l instanceof L.Renderer) || !l._container) return;
          const p = L.DomUtil.getPosition(l._container);
          const t = l._container.style.transform || '';
          if ((p && (p.x % 1 || p.y % 1)) || /scale\((?!1\))/.test(t) || /translate3d\(-?\d+\.\d/.test(t)) l._update();
        });
      });
    }
    map.on('zoomend moveend viewreset resize', sharpen);
    map.attributionControl.setPrefix(false);
    map.attributionControl.addAttribution('Contours © IGN · Vigilance © Météo-France');
    map.fitBounds(FRANCE_BOUNDS);

    // Limite de dézoom : la France entière remplit la carte, on ne peut pas dézoomer au-delà
    // (recalculée quand la carte change de taille). On ne peut pas non plus trop s'en éloigner.
    map.setMaxBounds(L.latLngBounds(FRANCE_BOUNDS).pad(0.25));
    function updateMinZoom() {
      const size = map.getSize();
      if (!size.x || !size.y) return; // carte encore cachée
      // getBoundsZoom est borné par le zoom minimum actuel : on le relâche avant le calcul,
      // sinon il ne pourrait jamais redescendre quand la fenêtre rétrécit.
      map.options.minZoom = 0;
      // Un cran de dézoom en plus que la France entière : les contours restent visibles avec une marge.
      map.setMinZoom(Math.max(0, map.getBoundsZoom(FRANCE_BOUNDS) - 1));
    }
    updateMinZoom();

    let tiles = null;
    const state = {
      vigilance: {},      // code -> { level, phenomena, manual }
      alertLevels: {},    // code -> niveau d'alerte M-Alert le plus élevé
      alertMeteoLevels: {}, // code -> niveau des alertes météo M-Alert
      alertOtherLevels: {}, // code -> niveau des autres alertes M-Alert (séisme, missile…)
      highlighted: new Set(),
      selected: new Set(),
      ncSelected: new Set(), // communes de Nouvelle-Calédonie choisies (vide : toute la Nouvelle-Calédonie)
      communeLevels: {},     // commune de Nouvelle-Calédonie -> niveau d'alerte (alertes sur quelques communes)
      sectionLevels: {},     // tronçon Vigicrues -> niveau d'alerte (alertes crues sur des tronçons)
      vicGeo: {},            // tronçon Vigicrues -> { name, latlngs } (tracés connus)
      vicSelected: new Set(), // tronçons choisis dans le sender
      vicMode: false,        // carte Vigicrues affichée (sinon carte Vigilance)
    };
    const layers = {};    // code -> layer
    const blinking = new Map(); // départements ajoutés qui clignotent : code -> fin (ms)
    const blinkPhaseOff = () => Math.floor(Date.now() / 500) % 2 === 1;
    const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    // Niveau effectivement affiché pour un département (alerte M-Alert ou vigilance), et sa nature.
    // Sur la carte Vigicrues, seuls les tronçons sont colorés : les départements restent neutres.
    function displayLevel(code) {
      if (state.vicMode) return { level: 0, kind: 'vig', alertLevel: 0, blinkOff: false };
      const vigObj = state.vigilance[code] || {};
      const vigLevel = vigObj.level || 0;
      // Une entrée manuelle (vigilance saisie ou corrigée à la main) prime sur les alertes météo
      // M-Alert ; les autres alertes (séisme, missile…) restent affichées.
      const meteoLevel = vigObj.manual ? 0 : ((state.alertMeteoLevels && state.alertMeteoLevels[code]) || 0);
      const otherLevel = (state.alertOtherLevels && state.alertOtherLevels[code]) || 0;
      const alertRaw = Math.max(meteoLevel, otherLevel);
      // Test à chaque mois : sa couleur partout (Nouvelle-Calédonie comprise), même sur une vigilance.
      const alertLevel = alertRaw >= vigLevel || (state.forced && state.forced.has(code)) ? alertRaw : 0;
      const blinkOff = blinking.has(code) && blinkPhaseOff();
      if (alertLevel && !blinkOff) return { level: alertLevel, kind: 'alert', alertLevel, blinkOff };
      return { level: vigLevel, kind: 'vig', alertLevel, blinkOff };
    }

    function styleFor(code) {
      const vig = state.vicMode ? null : state.vigilance[code];
      const level = vig ? vig.level : 0;
      const style = {
        fillColor: VIGILANCE[level] ? VIGILANCE[level].color : VIGILANCE[0].color,
        fillOpacity: tiles ? 0.55 : 0.85,
        color: '#0b1220',
        weight: 1.1,
        opacity: 1,
        dashArray: null,
      };
      // Vos départements : contour blanc en pointillés.
      if (state.highlighted.has(code)) {
        style.color = '#ffffff';
        style.weight = 2;
        style.dashArray = '5 4';
      }
      // Alerte M-Alert en cours : tout le département prend la couleur du niveau d'alerte, avec la
      // même luminosité et la même frontière noire que les autres départements.
      // Une vigilance plus forte (orange Météo-France sous une alerte M-Alert jaune) garde sa couleur.
      const shown = displayLevel(code);
      if (shown.alertLevel && !shown.blinkOff) {
        style.fillColor = LEVELS[shown.level].color;
        style.color = '#0b1220';
        style.weight = 1.1;
        style.dashArray = null;
      }
      if (state.selected.has(code)) {
        style.color = '#22d3ee';
        style.weight = 3;
        style.dashArray = '6 4';
        style.fillOpacity = Math.min(1, style.fillOpacity + 0.1);
      }
      return style;
    }

    // Mode daltonien : symbole du niveau (● ▲ ◆ ■ ★) sur les départements en alerte ou vigilance.
    const cuePane = map.createPane('cue');
    cuePane.style.zIndex = 615;
    cuePane.style.pointerEvents = 'none';
    const cueGroup = L.layerGroup().addTo(map);
    function renderCues() {
      cueGroup.clearLayers();
      if (!cb()) return;
      for (const code of Object.keys(layers)) {
        if (code === '988') continue;
        const shown = displayLevel(code);
        if (!shown.level || shown.level < 2) continue;
        const layer = layers[code];
        if (!layer) continue;
        cueGroup.addLayer(L.marker(layer.getBounds().getCenter(), {
          pane: 'cue', interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'level-cue', html: `<span>${M.levelGlyph(shown.level)}</span>`, iconSize: [20, 20], iconAnchor: [10, 10] }),
        }));
      }
    }

    // Le style n'est réappliqué que s'il a changé : chaque setStyle redessine la carte.
    // eslint-disable-next-line prefer-const
    let refreshLayer = function (code) {
      const layer = layers[code];
      if (!layer) return;
      const style = styleFor(code);
      const key = JSON.stringify(style);
      if (layer._malertStyle === key) return;
      layer._malertStyle = key;
      layer.setStyle(style);
      // Les contours importants passent au premier plan pour rester visibles.
      if (state.alertLevels[code] || state.selected.has(code) || state.highlighted.has(code)) layer.bringToFront();
    };

    function refreshAll() {
      Object.keys(layers).forEach(refreshLayer);
    }

    const geo = L.geoJSON(insetData(window.MALERT_DEPARTMENTS || { features: [] }), {
      style: (f) => styleFor(f.properties.code),
      onEachFeature: (feature, layer) => {
        const code = feature.properties.code;
        layers[code] = layer;
        layer.bindTooltip(() => (options.tooltip ? options.tooltip(code, feature.properties.nom) : feature.properties.nom), {
          sticky: true,
          direction: 'top',
          className: 'dep-tooltip',
          offset: [0, -8],
        });
        layer.on('mouseover', () => {
          layer._malertStyle = null;
          layer.setStyle({ weight: Math.max(2.5, styleFor(code).weight), color: '#ffffff' });
        });
        layer.on('mouseout', () => refreshLayer(code));
        layer.on('click', (e) => {
          if (options.onDepartmentClick) options.onDepartmentClick(code, feature.properties.nom, e);
        });
      },
    }).addTo(map);

    // Nouvelle-Calédonie par communes (contours data.gouv.nc) : dessinées dans l'encart à la place du
    // bloc « 988 », de la couleur de la Nouvelle-Calédonie (vigilance et alertes de 988), nom de la
    // commune au survol. Un clic choisit la commune (onCommuneClick, sender) ou la Nouvelle-Calédonie.
    // Alerte sur quelques communes (ncCommunes) : seules ces communes prennent sa couleur.
    function ncStyle(feature) {
      const st = styleFor('988');
      const code = feature.properties.code;
      const s = { ...st, weight: st.weight > 1.5 ? st.weight : 0.6 };
      if (state.ncSelected.size && state.selected.has('988')) {
        if (state.ncSelected.has(code)) Object.assign(s, { color: '#22d3ee', weight: 2.5, dashArray: '6 4' });
        else Object.assign(s, { color: '#0b1220', weight: 0.6, dashArray: null });
      }
      const vig988 = state.vicMode ? {} : state.vigilance['988'] || {};
      const lv = !state.vicMode && !vig988.manual ? state.communeLevels[code] : 0;
      const vigLevel = vig988.level || 0;
      if (lv && lv >= vigLevel && LEVELS[lv]) s.fillColor = LEVELS[lv].color;
      return s;
    }
    const ncData = window.MALERT_NC_COMMUNES && window.MALERT_NC_COMMUNES.features ? window.MALERT_NC_COMMUNES : null;
    let ncLayer = null;
    if (ncData && layers['988']) {
      layers['988'].setStyle({ fillOpacity: 0, opacity: 0 });
      layers['988']._ncHidden = true;
      const moved = { ...ncData, features: ncData.features.map((f) => ({ ...f, geometry: { ...f.geometry, coordinates: f.geometry.coordinates.map((poly) => poly.map((ring) => ring.map(([lon, lat]) => toMap(lat, lon).reverse()))) } })) };
      ncLayer = L.geoJSON(moved, {
        style: ncStyle,
        onEachFeature: (feature, layer) => {
          layer.bindTooltip(() => {
            const base = options.tooltip ? options.tooltip('988', 'Nouvelle-Calédonie') : 'Nouvelle-Calédonie';
            return `<b>${M.escapeHtml(feature.properties.nom)}</b> · ${base}`;
          }, { sticky: true, direction: 'top', className: 'dep-tooltip', offset: [0, -8] });
          layer.on('mouseover', () => layer.setStyle({ weight: 2, color: '#ffffff' }));
          layer.on('mouseout', () => layer.setStyle(ncStyle(feature)));
          layer.on('click', (e) => {
            if (options.onCommuneClick) options.onCommuneClick(feature.properties.code, feature.properties.nom, e);
            else if (options.onDepartmentClick) options.onDepartmentClick('988', 'Nouvelle-Calédonie', e);
          });
        },
      }).addTo(map);
    }
    const baseRefresh = refreshLayer;
    refreshLayer = (code) => {
      if (code === '988' && layers['988'] && layers['988']._ncHidden) {
        const st = styleFor('988');
        // Quelques communes choisies : leur contour seulement, pas celui de toute la Nouvelle-Calédonie.
        const partial = state.ncSelected.size && state.selected.has('988');
        layers['988'].setStyle({ ...st, fillOpacity: 0, opacity: st.dashArray && !partial ? st.opacity : 0 });
        if (ncLayer) ncLayer.setStyle(ncStyle);
        return;
      }
      baseRefresh(code);
    };

    // Vigicrues : tronçons de rivières colorés par niveau de vigilance crues (carte « Vigicrues »).
    const vicPane = map.createPane('vigicrues');
    vicPane.style.zIndex = 460;
    vicPane.style.pointerEvents = 'none';
    const vicGroup = L.layerGroup().addTo(map);
    const zoneGroup = L.layerGroup().addTo(map); // zones des alertes géolocalisées
    const drawGroup = L.layerGroup().addTo(map); // zone en cours de dessin (sender)
    // Alertes crues sur des tronçons : tronçons de la couleur de l'alerte, au-dessus de la carte Vigicrues.
    const vicAlertPane = map.createPane('vicalert');
    vicAlertPane.style.zIndex = 462;
    vicAlertPane.style.pointerEvents = 'none';
    const vicAlertGroup = L.layerGroup().addTo(map);
    function drawSectionAlerts() {
      vicAlertGroup.clearLayers();
      const ids = Object.keys(state.sectionLevels).sort((a, b) => state.sectionLevels[a] - state.sectionLevels[b]);
      const sel = [...state.vicSelected].filter((id) => !state.sectionLevels[id]);
      for (const id of [...ids, ...sel]) {
        const g = state.vicGeo[id];
        if (!g) continue;
        const lv = state.sectionLevels[id];
        // Même mise en forme que les tronçons en vigilance de la carte Vigicrues (trait de 5, liseré sombre).
        L.polyline(g.latlngs, { pane: 'vicalert', color: '#0b1220', weight: 7.5, opacity: 0.85, interactive: false }).addTo(vicAlertGroup);
        L.polyline(g.latlngs, { pane: 'vicalert', color: lv ? LEVELS[lv].color : '#22d3ee', weight: 5, opacity: 1, dashArray: lv ? dashFor(lv) : null, interactive: false }).addTo(vicAlertGroup);
        // Tronçon choisi dans le sender : fin trait cyan en pointillés par-dessus.
        if (lv && state.vicSelected.has(id)) L.polyline(g.latlngs, { pane: 'vicalert', color: '#22d3ee', weight: 2, opacity: 1, dashArray: '6 6', interactive: false }).addTo(vicAlertGroup);
      }
    }
    function keepGeometry(data) {
      for (const sec of (data && data.sections) || []) {
        if (sec.lines && sec.lines.length) state.vicGeo[sec.id] = { name: sec.name, latlngs: sec.lines.map((line) => line.map(([lon, lat]) => toMap(lat, lon))) };
      }
    }
    const vicColor = (level) => {
      if (cb()) return (VIGILANCE[level] || VIGILANCE[1]).color;
      return ({ 1: '#31aa35', 2: VIGILANCE[2].color, 3: VIGILANCE[3].color, 4: VIGILANCE[4].color })[level] || '#31aa35';
    };

    // Cadre et nom de l'encart.
    L.rectangle(INSET_BOX, { interactive: false, color: '#64748b', weight: 1, dashArray: '4 4', fill: false }).addTo(map);
    L.marker([INSET_BOX[1][0], (INSET_BOX[0][1] + INSET_BOX[1][1]) / 2], {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'inset-label', html: 'Nouvelle-Calédonie', iconSize: [140, 16], iconAnchor: [70, -2] }),
    }).addTo(map);

    // Leaflet recalcule mal la taille si le conteneur change (panneaux, mobile).
    const ro = new ResizeObserver(() => {
      map.invalidateSize();
      updateMinZoom();
    });
    ro.observe(document.getElementById(elementId));

    // Alertes tsunami et vagues-submersion : trait épais de la couleur du niveau le long des côtes touchées (comme
    // JQuake), au-dessus de tout le reste, qui clignote (2 s allumé, 0,75 s éteint : classe coast-blink).
    // Les départements sans côte ne sont pas tracés.
    const tsunamiPane = map.createPane('tsunami');
    tsunamiPane.style.zIndex = 470;
    tsunamiPane.style.pointerEvents = 'none';
    tsunamiPane.classList.add('coast-blink');
    const tsunamiRenderer = L.svg({ pane: 'tsunami', padding: 0.5 });
    const tsunamiGroup = L.layerGroup().addTo(map);
    // Vigilance vagues-submersion du jour affiché (Météo-France, ou prévision M-Alert après-demain) :
    // même trait le long des côtes, qui clignote aussi (sous les alertes).
    const vigCoastPane = map.createPane('vigcoast');
    vigCoastPane.style.zIndex = 465;
    vigCoastPane.style.pointerEvents = 'none';
    vigCoastPane.classList.add('coast-blink'); // clignote comme les alertes (2 s allumé, 0,75 s éteint)
    const vigCoastRenderer = L.svg({ pane: 'vigcoast', padding: 0.5 });
    const vigCoastGroup = L.layerGroup().addTo(map);
    const coastKeys = new Map();

    /** Niveaux des alertes en cours (départements, côtes) et vigilance vagues-submersion sur les côtes. */
    function applyAlerts() {
      const levels = {};
      const meteoLevels = {};
      const otherLevels = {};
      const tsunami = {};
      const communeLevels = {};
      const sectionLevels = {};
      for (const a of state.alerts || []) {
        let codes = a.departments.includes('ALL') ? Object.keys(layers) : a.departments;
        // Tsunami et vagues-submersion : la côte est colorée, pas le département.
        const coastal = a.category === 'tsunami' || ((a.category || 'meteo') === 'meteo' && COASTAL_PHENOMENA.has(Number(a.phenomenon)));
        const target = coastal ? tsunami : levels;
        const meteo = (a.category || 'meteo') === 'meteo';
        // Niveau sur le département : les alertes météo sont distinguées des autres pour la priorité
        // aux entrées manuelles de vigilance.
        const addLevel = (c, lv) => { if (target !== levels) { target[c] = Math.max(target[c] || 0, lv); return; } levels[c] = Math.max(levels[c] || 0, lv); const bucket = meteo ? meteoLevels : otherLevels; bucket[c] = Math.max(bucket[c] || 0, lv); };
        // Tsunami avec tableau par côte : chaque côte prend son propre niveau.
        if (a.category === 'tsunami' && Array.isArray(a.tsunamiTable) && a.tsunamiTable.length) {
          for (const r of a.tsunamiTable) target[r.department] = Math.max(target[r.department] || 0, r.level);
          continue;
        }
        // Vent violent et vagues-submersion automatiques : les départements prévus le jour affiché.
        if (state.dayDate && a.forecastTable && Array.isArray(a.forecastTable.rows)) {
          const deps = a.departments.includes('ALL') ? null : new Set(a.departments);
          for (const r of a.forecastTable.rows) {
            if (deps && !deps.has(r.department)) continue;
            const from = (r.from || '').slice(0, 10);
            const to = (r.to || r.from || '').slice(0, 10);
            if (from && (state.dayDate < from || state.dayDate > to)) continue;
            addLevel(r.department, r.level);
          }
          continue;
        }
        // Nouvelle-Calédonie, alerte sur quelques communes : ces communes seulement.
        if (!coastal && Array.isArray(a.ncCommunes) && a.ncCommunes.length && codes.includes('988')) {
          for (const k of a.ncCommunes) communeLevels[k] = Math.max(communeLevels[k] || 0, a.level);
          codes = codes.filter((c) => c !== '988');
        }
        // Crues sur des tronçons choisis : sur la carte Vigicrues, les tronçons prennent la couleur ;
        // sur la carte Vigilance, ce sont leurs départements (cas général ci-dessous).
        if (state.vicMode && !coastal && Number(a.phenomenon) === 4 && (a.category || 'meteo') === 'meteo' && Array.isArray(a.vicSections) && a.vicSections.length) {
          for (const id of a.vicSections) sectionLevels[id] = Math.max(sectionLevels[id] || 0, a.level);
          continue;
        }
        for (const c of codes) addLevel(c, a.level);
      }
      state.communeLevels = communeLevels;
      state.sectionLevels = sectionLevels;
      state.forced = new Set((state.alerts || []).filter((a) => a.category === 'testmensuel').flatMap((a) => (a.departments.includes('ALL') ? Object.keys(layers) : a.departments)));
      drawSectionAlerts();
      const vigCoast = {};
      for (const [c, v] of Object.entries(state.vigilance || {})) {
        const ph = (v.phenomena || []).find((p) => COASTAL_PHENOMENA.has(p.id));
        if (ph && ph.level >= 2) vigCoast[c] = ph.level;
      }
      state.alertLevels = levels;
      state.alertMeteoLevels = meteoLevels;
      state.alertOtherLevels = otherLevels;
      refreshAll();
      renderCues();
      renderTsunami(tsunami);
      drawCoasts(vigCoast, vigCoastGroup, vigCoastRenderer);
    }

    function renderTsunami(levels) {
      drawCoasts(levels, tsunamiGroup, tsunamiRenderer);
    }

    /** Trait de côte affiché d'un département (encart pour la Nouvelle-Calédonie). */
    function coastLine(c) {
      const lines = (window.MALERT_COASTS || {})[c] || [];
      return c === '988' ? lines.map((line) => line.map(([la, lo]) => toMap(la, lo))) : lines;
    }

    function drawCoasts(levels, group, renderer) {
      const coasts = window.MALERT_COASTS || {};
      const codes = Object.keys(levels).filter((c) => coasts[c]).sort((a, b) => levels[a] - levels[b]);
      const key = `${cb() ? 'cb' : ''}|` + codes.map((c) => `${c}:${levels[c]}`).join(',');
      if (key === coastKeys.get(group)) return;
      coastKeys.set(group, key);
      group.clearLayers();
      // Liseré sombre sous les traits (comme JQuake), pour qu'ils ressortent sur la carte.
      for (const c of codes) {
        group.addLayer(L.polyline(coastLine(c), {
          renderer, interactive: false, color: '#05070d', weight: 8, opacity: 0.9, lineCap: 'round', lineJoin: 'round',
        }));
      }
      for (const c of codes) { // niveaux croissants : le plus grave est tracé par-dessus
        group.addLayer(L.polyline(coastLine(c), {
          renderer, interactive: false, color: LEVELS[levels[c]].color, weight: 5, opacity: 1, lineCap: 'round', lineJoin: 'round',
          dashArray: dashFor(levels[c]),
        }));
      }
    }

    // Départements ajoutés à une alerte déjà en cours : ils clignotent 5 s (0,5 s couleur de
    // l'alerte, 0,5 s couleur habituelle), tous ensemble sur la même horloge, comme les alertes
    // précoces japonaises ; les autres restent fixes.
    const knownDeps = new Map(); // id d'alerte -> départements déjà affichés
    const blinkTimer = { id: null };
    function blinkAdded(alerts) {
      const live = new Set();
      const now = Date.now();
      let added = false;
      for (const a of alerts) {
        live.add(a.id);
        const coastal = a.category === 'tsunami' || ((a.category || 'meteo') === 'meteo' && COASTAL_PHENOMENA.has(Number(a.phenomenon)));
        const codes = a.departments.includes('ALL') ? Object.keys(layers) : a.departments;
        const before = knownDeps.get(a.id);
        knownDeps.set(a.id, new Set(codes));
        if (!before || coastal) continue; // nouvelle alerte : pas de clignotement
        for (const code of codes) {
          if (before.has(code) || !layers[code] || reducedMotion()) continue;
          blinking.set(code, 0);
          added = true;
        }
      }
      if (added) {
        // Fin commune, sur une seconde ronde (phase allumée) : tous s'arrêtent ensemble.
        const end = Math.ceil((now + 5000) / 1000) * 1000;
        for (const code of blinking.keys()) blinking.set(code, Math.max(end, blinking.get(code)));
      }
      for (const id of [...knownDeps.keys()]) if (!live.has(id)) knownDeps.delete(id);
      if (added && !blinkTimer.id) blinkTick();
    }
    function blinkTick() {
      const now = Date.now();
      for (const [code, until] of [...blinking]) if (now >= until) blinking.delete(code);
      for (const code of Object.keys(layers)) if (state.alertLevels[code] || blinking.has(code)) refreshLayer(code);
      blinkTimer.id = blinking.size ? setTimeout(blinkTick, 500 - (now % 500) + 5) : null;
    }

    // Stations sismiques (détection dans M-Alert-sender) : points colorés selon le signal, comme
    // GlobalQuake ; dessinés sur un canvas (plusieurs centaines de points mis à jour chaque seconde).
    const stationPane = map.createPane('stations');
    stationPane.style.zIndex = 465;
    stationPane.style.pointerEvents = 'none';
    const stationRenderer = L.canvas({ pane: 'stations', padding: 0.2 });
    const stationGroup = L.layerGroup().addTo(map);
    const stationMarkers = new Map();

    function stationStyle(s) {
      if (!s.live) return { color: '#1e293b', fillColor: '#64748b', fillOpacity: 0.45, weight: 1 };
      if (s.triggered) return { color: '#ffffff', fillColor: '#ef4444', fillOpacity: 1, weight: 1.5 };
      const fill = s.ratio >= 3 ? '#eab308' : s.ratio >= 2 ? '#22c55e' : '#3b82f6';
      return { color: '#0b1220', fillColor: fill, fillOpacity: 0.9, weight: 1 };
    }

    // Épicentres des tremblements de terre : croix de la couleur du niveau (comme JQuake).
    const epicenterPane = map.createPane('epicenter');
    epicenterPane.style.zIndex = 640; // au-dessus des contours, sous les info-bulles (650)
    const epicenterGroup = L.layerGroup().addTo(map);
    let draftMarker = null;

    function crossIcon(level, draft, size = 32) {
      const color = LEVELS[level] ? LEVELS[level].color : '#ffffff';
      const svg = `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true">
        <path d="M6 6 26 26 M26 6 6 26" stroke="#0b1220" stroke-width="11" stroke-linecap="round"/>
        <path d="M6 6 26 26 M26 6 6 26" stroke="#ffffff" stroke-width="7.5" stroke-linecap="round"/>
        <path d="M6 6 26 26 M26 6 6 26" stroke="${color}" stroke-width="4" stroke-linecap="round"${draft ? ' stroke-dasharray="4 3"' : ''}/>
      </svg>`;
      return L.divIcon({ className: 'epicenter-icon', html: svg, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
    }

    // Intensités estimées par département pendant un séisme (pastilles carrées comme les cartes
    // d'intensité japonaises), sous la croix de l'épicentre.
    const intensityPane = map.createPane('intensity');
    intensityPane.style.zIndex = 630;
    intensityPane.style.pointerEvents = 'none';
    const intensityGroup = L.layerGroup().addTo(map);
    let intensityKey = '';

    function shindoIcon(shindo) {
      const sh = M.SHINDO[shindo] || M.SHINDO[0];
      // Échelle choisie dans M-Alert (shindo, ou Mercalli : « V », « VI »…) ; couleur de l'intensité shindo.
      const label = M.getIntensityScale && M.getIntensityScale() === 'mercalli'
        ? M.intensityLabel(shindo).replace('+', '<small>+</small>')
        : String(shindo).replace(/([0-9])([+-])$/, '$1<small>$2</small>');
      return L.divIcon({
        className: 'shindo-pin', iconSize: [22, 22], iconAnchor: [11, 11],
        html: `<span class="shindo-badge" style="background:${sh.color};color:${sh.text}">${label}</span>`,
      });
    }

    // Aperçu des épicentres (séismes EMSC dans M-Alert-sender), indépendant des alertes en cours.
    const previewGroup = L.layerGroup().addTo(map);
    let simMarker = null; // séisme à simuler (onglet 📡 du sender)

    function renderEpicenters(alerts) {
      epicenterGroup.clearLayers();
      for (const a of [...alerts].sort((x, y) => x.level - y.level)) {
        epicenterGroup.addLayer(L.marker(shown(a.epicenter.lat, a.epicenter.lon), {
          icon: crossIcon(a.level), pane: 'epicenter', keyboard: false, title: `Épicentre — ${a.title}${M.quakeSummary(a) ? ` (${M.quakeSummary(a)})` : ''}`,
        }));
      }
    }

    // Point dans un polygone Leaflet (anneaux et multipolygones, règle pair-impair).
    // Ondes sismiques P et S : cercles qui s'élargissent depuis l'épicentre (vitesses moyennes dans
    // la croûte), visibles tant que l'onde S n'a pas parcouru WAVE_MAX_KM.
    const VP = 6.5; // km/s
    const VS = 3.75; // km/s
    const WAVE_MAX_KM = 1500;
    const wavePane = map.createPane('waves');
    wavePane.style.zIndex = 465; // au-dessus du masque hors de France : les ondes passent aussi en mer
    wavePane.style.pointerEvents = 'none';
    const waves = new Map(); // id -> { lat, lon, depth, t0, p, s }
    let waveTimer = null;
    // Une seule surface de dessin (canvas) pour toutes les ondes, réutilisée à chaque révision du
    // séisme : recréer un rendu SVG par révision les accumulait et ralentissait l'application.
    const waveRenderer = L.canvas({ pane: 'waves', padding: 0.1 });
    const appHidden = () => document.hidden || document.documentElement.classList.contains('app-hidden');

    /** Rayon (km) en surface du front d'onde de vitesse v, t secondes après le séisme. */
    function frontKm(v, t, depth) {
      const d = v * t;
      return d > depth ? Math.sqrt(d * d - depth * depth) : 0;
    }

    /** Distance (km) de l'épicentre au coin le plus éloigné de la carte affichée. */
    function farthestVisibleKm(lat, lon) {
      const b = map.getBounds();
      const c = L.latLng(shown(lat, lon));
      return Math.max(...[b.getNorthWest(), b.getNorthEast(), b.getSouthWest(), b.getSouthEast()].map((p) => c.distanceTo(p) / 1000));
    }

    function drawWaves() {
      if (appHidden()) return; // fenêtre cachée : rien à dessiner
      const now = Date.now();
      for (const [id, w] of waves) {
        const t = (now - w.t0) / 1000;
        if (t < 0) continue;
        const sKm = frontKm(VS, t, w.depth);
        // Onde S au-delà de WAVE_MAX_KM ou de toute la carte affichée : plus rien à montrer.
        if (sKm > WAVE_MAX_KM || sKm * w.k > farthestVisibleKm(w.lat, w.lon)) {
          w.p.remove();
          w.s.remove();
          waves.delete(id);
          continue;
        }
        const pKm = frontKm(VP, t, w.depth);
        // Onde P sortie de la carte : on ne la redessine plus.
        if (!w.pOut) {
          if (pKm * w.k > farthestVisibleKm(w.lat, w.lon)) { w.p.remove(); w.pOut = true; } else w.p.setRadius(Math.max(1, pKm * 1000 * w.k));
        }
        w.s.setRadius(Math.max(1, sKm * 1000 * w.k)); // encart : rayons réduits comme l'île
      }
      if (!waves.size) {
        clearInterval(waveTimer);
        waveTimer = null;
      }
    }

    /** Ondes des séismes en cours : [{ id, lat, lon, depth, originTime }]. */
    function setWaves(list) {
      const keep = new Set();
      for (const q of list) {
        const t0 = new Date(q.originTime).getTime();
        if (!Number.isFinite(t0) || frontKm(VS, (Date.now() - t0) / 1000, q.depth || 0) > WAVE_MAX_KM) continue;
        keep.add(q.id);
        const old = waves.get(q.id);
        if (old) {
          // Révision du séisme : mêmes cercles, déplacés (pas de nouveau calque).
          if (old.lat !== q.lat || old.lon !== q.lon) { old.p.setLatLng(shown(q.lat, q.lon)); old.s.setLatLng(shown(q.lat, q.lon)); }
          Object.assign(old, { lat: q.lat, lon: q.lon, depth: q.depth || 0, t0 });
          continue;
        }
        waves.set(q.id, {
          lat: q.lat, lon: q.lon, depth: q.depth || 0, t0, pOut: false, k: pacific(q.lon) ? K : 1,
          p: L.circle(shown(q.lat, q.lon), { radius: 1, renderer: waveRenderer, interactive: false, color: '#60a5fa', weight: 2, opacity: 0.9, fill: false }).addTo(map),
          s: L.circle(shown(q.lat, q.lon), { radius: 1, renderer: waveRenderer, interactive: false, color: '#f43f5e', weight: 3, opacity: 0.95, fillColor: '#f43f5e', fillOpacity: 0.08 }).addTo(map),
        });
      }
      for (const [id, w] of waves) {
        if (!keep.has(id)) { w.p.remove(); w.s.remove(); waves.delete(id); }
      }
      drawWaves();
      // 10 images par seconde suffisent pour un front qui avance de quelques km par seconde.
      if (waves.size && !waveTimer) waveTimer = setInterval(drawWaves, 100);
    }

    function containsPoint(latlngs, lat, lon) {
      const rings = [];
      (function collect(arr) {
        if (arr.length && arr[0] instanceof L.LatLng) rings.push(arr);
        else arr.forEach(collect);
      }(latlngs));
      let inside = false;
      for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[i];
          const b = ring[j];
          if ((a.lat > lat) !== (b.lat > lat) && lon < ((b.lng - a.lng) * (lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
        }
      }
      return inside;
    }

    // Cache hors de France : un polygone de la couleur du fond couvrant le monde entier, percé
    // de chaque département. Placé au-dessus des noms de villes, il masque les autres pays.
    let mask = null;
    function franceMask() {
      if (mask) return mask;
      if (!map.getPane('mask')) {
        const pane = map.createPane('mask');
        pane.style.zIndex = 460;
        pane.style.pointerEvents = 'none';
      }
      const holes = [];
      for (const layer of Object.values(layers)) {
        const latlngs = layer.getLatLngs();
        // Polygon : [contour, trous…] ; MultiPolygon : [[contour, trous…], …]
        const polygons = Array.isArray(latlngs[0][0]) ? latlngs : [latlngs];
        for (const polygon of polygons) holes.push(polygon[0]);
      }
      const world = [[-89, -179.9], [89, -179.9], [89, 179.9], [-89, 179.9]];
      const bg = getComputedStyle(map.getContainer()).backgroundColor || '#0b1220';
      mask = L.polygon([world, ...holes], {
        pane: 'mask', renderer: L.svg({ pane: 'mask' }), interactive: false, stroke: false, fillColor: bg, fillOpacity: 1,
      });
      return mask;
    }

    const METRO_BOUNDS = [[41.3, -5.3], [51.1, 9.6]];
    return {
      leaflet: map,

      /** Zone affichée : 'all' (France entière), 'metro' (métropole) ou 'nc' (Nouvelle-Calédonie). */
      setZone(zone) {
        const b = zone === 'nc' ? L.latLngBounds(INSET_BOX).pad(0.08) : zone === 'metro' ? L.latLngBounds(METRO_BOUNDS) : L.latLngBounds(FRANCE_BOUNDS);
        map.fitBounds(b, { animate: false });
        sharpen();
      },

      /**
       * Carte Vigicrues : { sections: [{ id, name, level, lines: [[[lon, lat]…]…] }] } ou null (retirée).
       * Tronçons en vert fin, en jaune, orange ou rouge plus épais au-dessus.
       */
      setVigicrues(data) {
        vicGroup.clearLayers();
        const mode = Boolean(data);
        if (data) keepGeometry(data);
        // Changement de carte : alertes crues sur tronçons redessinées (tronçons ou départements).
        if (mode !== state.vicMode) { state.vicMode = mode; applyAlerts(); } else drawSectionAlerts();
        if (!data || !Array.isArray(data.sections)) return;
        const list = data.sections.slice().sort((x, y) => x.level - y.level);
        for (const sec of list) {
          if (!sec.lines || !sec.lines.length) continue;
          const latlngs = sec.lines.map((line) => line.map(([lon, lat]) => toMap(lat, lon)));
          const w = sec.level >= 2 ? 5 : 2.5;
          if (sec.level >= 2) L.polyline(latlngs, { pane: 'vigicrues', color: '#0b1220', weight: w + 2.5, opacity: 0.85, interactive: false }).addTo(vicGroup);
          L.polyline(latlngs, { pane: 'vigicrues', color: vicColor(sec.level), weight: w, opacity: 1, dashArray: dashFor(sec.level), interactive: false }).addTo(vicGroup);
          // Sender : tronçon cliquable (trait large invisible, au-dessus des départements).
          if (options.onSectionClick) {
            const hit = L.polyline(latlngs, { color: '#000', opacity: 0, weight: 20 }).addTo(vicGroup);
            hit.bindTooltip(sec.name || sec.id, { sticky: true, className: 'dep-tooltip' });
            hit.on('click', (e) => { L.DomEvent.stopPropagation(e); options.onSectionClick(sec.id, sec); });
          }
        }
      },

      /** Tracés des tronçons Vigicrues (pour les alertes crues sur des tronçons, en carte de vigilance aussi). */
      setRiverGeometry(data) {
        keepGeometry(data);
        drawSectionAlerts();
      },

      /** Tronçons choisis dans le sender (alerte crues). */
      setSelectedSections(ids) {
        state.vicSelected = new Set(ids || []);
        drawSectionAlerts();
      },

      /**
       * Vigilance du jour affiché ; date (AAAA-MM-JJ, heure de Paris) : jour affiché, pour ne montrer
       * des alertes vent et vagues-submersion automatiques que les départements prévus ce jour-là.
       */
      setVigilance(departments, date) {
        state.vigilance = departments || {};
        state.dayDate = date || null;
        applyAlerts();
      },

      /** Stations sismiques [{ key, lat, lon, ratio, triggered, live }] ; null ou [] pour les retirer. */
      setStations(list) {
        const seen = new Set();
        for (const s of list || []) {
          seen.add(s.key);
          let m = stationMarkers.get(s.key);
          if (!m) {
            m = L.circleMarker(toMap(s.lat, s.lon), { renderer: stationRenderer, interactive: false, radius: 3.5 });
            stationGroup.addLayer(m);
            stationMarkers.set(s.key, m);
          }
          m.setStyle(stationStyle(s));
          m.setRadius(s.triggered ? 6 : 3.5);
        }
        for (const [key, m] of stationMarkers) {
          if (seen.has(key)) continue;
          stationGroup.removeLayer(m);
          stationMarkers.delete(key);
        }
      },

      setAlerts(alerts) {
        state.alerts = alerts || [];
        // Alertes géolocalisées : zone dessinée (contour de la couleur du niveau, hachuré).
        zoneGroup.clearLayers();
        for (const a of state.alerts) {
          const z = a.geoZone;
          if (!z || !Array.isArray(z.points) || z.points.length < 3) continue;
          L.polygon(z.points.map(([la, lo]) => toMap(la, lo)), { pane: 'tsunami', color: '#ffffff', weight: 4, opacity: 0.9, fill: false, interactive: false }).addTo(zoneGroup);
          L.polygon(z.points.map(([la, lo]) => toMap(la, lo)), { pane: 'tsunami', color: LEVELS[a.level].color, weight: 2.5, dashArray: '8 5', fillColor: LEVELS[a.level].color, fillOpacity: 0.35, interactive: false }).addTo(zoneGroup);
        }
        blinkAdded(state.alerts);
        applyAlerts();
        renderEpicenters((alerts || []).filter((a) => a.epicenter));
        setWaves((alerts || []).filter((a) => a.category === 'seisme' && a.epicenter).map((a) => ({
          id: a.id, lat: a.epicenter.lat, lon: a.epicenter.lon, depth: Number(a.depth) || 10, originTime: a.originTime || a.createdAt,
        })));
      },

      /**
       * Arrivée des ondes P et S en un point : { km (distance épicentrale), p, s } en secondes
       * depuis le séisme (estimation à vitesses moyennes).
       */
      waveArrival(epicenter, depth, lat, lon) {
        const km = map.distance([epicenter.lat, epicenter.lon], [lat, lon]) / 1000;
        const hypo = Math.hypot(km, Number(depth) || 10);
        return { km, p: hypo / VP, s: hypo / VS };
      },

      /**
       * Intensités estimées par département [{ code, shindo }] (vide pour les retirer) ; redessinées
       * seulement si elles changent.
       */
      setIntensities(list) {
        const key = (M.getIntensityScale ? M.getIntensityScale() : '') + (list || []).map((x) => `${x.code}:${x.shindo}`).join(',');
        if (key === intensityKey) return;
        intensityKey = key;
        intensityGroup.clearLayers();
        for (const { code, shindo } of list || []) {
          const layer = layers[code];
          if (!layer) continue;
          intensityGroup.addLayer(L.marker(layer.getBounds().getCenter(), {
            icon: shindoIcon(shindo), pane: 'intensity', keyboard: false, interactive: false,
          }));
        }
      },

      /** Centre (approximatif) d'un département. */
      /**
       * Distance (km) de ce point au département (0 s'il est dedans) : le point du département le
       * plus proche, là où un séisme est le plus fort (intensités de la carte).
       */
      departmentKm(code, lat, lon) {
        const rings = deptRings()[code];
        if (!rings) return null;
        const kx = Math.cos(lat * Math.PI / 180) * 111.32;
        let inside = false;
        let best = Infinity;
        for (const ring of rings) {
          let inRing = false;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inRing = !inRing;
            // Distance au segment (projection plane locale, suffisante à ces échelles).
            const ax = (xj - lon) * kx; const ay = (yj - lat) * 110.57;
            const bx = (xi - lon) * kx; const by = (yi - lat) * 110.57;
            const dx = bx - ax; const dy = by - ay;
            const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
            best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
          }
          if (inRing) inside = !inside;
        }
        return inside ? 0 : best;
      },

      departmentCenter(code) {
        const layer = layers[code];
        if (!layer) return null;
        const c = layer.getBounds().getCenter();
        return toReal(c.lat, c.lng); // vraies coordonnées (calculs de distance)
      },

      /** Croix d'épicentre en cours de saisie (sender), ou null pour la retirer. */
      setDraftEpicenter(epicenter, level) {
        if (draftMarker) draftMarker.remove();
        draftMarker = epicenter ? L.marker(shown(epicenter.lat, epicenter.lon), { icon: crossIcon(level, true), pane: 'epicenter', interactive: false, keyboard: false }).addTo(map) : null;
      },

      /**
       * Aperçu d'épicentres : [{ id, lat, lon, level, label }] en croix pointillées ; celui dont
       * l'id vaut selected est agrandi avec son info-bulle ouverte. onClick(id) au clic.
       */
      setPreviewEpicenters(list, { selected, onClick } = {}) {
        previewGroup.clearLayers();
        const sorted = [...(list || [])].sort((a, b) => (a.id === selected) - (b.id === selected) || (a.level || 0) - (b.level || 0));
        for (const q of sorted) {
          const big = q.id === selected;
          const marker = L.marker(shown(q.lat, q.lon), {
            icon: crossIcon(q.level, true, big ? 34 : 22), pane: 'epicenter', keyboard: false, zIndexOffset: big ? 1000 : 0,
          });
          if (q.label) marker.bindTooltip(q.label, { direction: 'top', offset: [0, big ? -16 : -10], permanent: big, className: 'epi-tip' });
          if (onClick) marker.on('click', () => onClick(q.id));
          previewGroup.addLayer(marker);
        }
      },

      /** Croix rouge du séisme à simuler (sender), avec son étiquette ; null pour la retirer. */
      setSimEpicenter(point, label) {
        if (simMarker) simMarker.remove();
        simMarker = null;
        if (!point) return;
        simMarker = L.marker(shown(point.lat, point.lon), { icon: crossIcon(4, false, 34), pane: 'epicenter', interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(map);
        if (label) simMarker.bindTooltip(label, { direction: 'top', offset: [0, -16], permanent: true, className: 'epi-tip' });
      },

      /** Code du département contenant ce point, ou null (en mer, hors de France). */
      departmentAt(lat, lon) {
        const [y, x] = toMap(lat, lon);
        return Object.keys(layers).find((c) => containsPoint(layers[c].getLatLngs(), y, x)) || null;
      },

      /**
       * Zone en cours de dessin (sender) : points [[lat, lon]…] en vraies coordonnées ; closed :
       * polygone fermé (zone finie) ou ligne (en cours). null : retirée.
       */
      setDrawZone(points, { closed = false, level = 3 } = {}) {
        drawGroup.clearLayers();
        if (!points || !points.length) return;
        const ll = points.map(([la, lo]) => toMap(la, lo));
        const col = (LEVELS[level] || LEVELS[3]).color;
        if (closed && ll.length >= 3) {
          L.polygon(ll, { color: '#ffffff', weight: 4, fill: false, interactive: false }).addTo(drawGroup);
          L.polygon(ll, { color: col, weight: 2.5, dashArray: '8 5', fillColor: col, fillOpacity: 0.3, interactive: false }).addTo(drawGroup);
        } else {
          L.polyline(ll, { color: '#22d3ee', weight: 3, dashArray: '6 4', interactive: false }).addTo(drawGroup);
        }
        // Sommets marqués d'un point (zone posée point par point) ; pas pour un tracé à main levée (nombreux points).
        if (ll.length <= 30) for (const p of ll) L.circleMarker(p, { radius: 4, color: '#0b1220', weight: 1, fillColor: '#22d3ee', fillOpacity: 1, interactive: false }).addTo(drawGroup);
      },

      /** Point cliqué sur la carte -> vraies coordonnées (encart de la Nouvelle-Calédonie). */
      toReal(latlng) {
        return toReal(latlng.lat, latlng.lng);
      },

      setHighlighted(codes) {
        state.highlighted = new Set(codes || []);
        refreshAll();
      },

      setSelected(codes) {
        state.selected = new Set(codes || []);
        refreshAll();
      },

      /** Communes de Nouvelle-Calédonie choisies (sender) : vide = toute la Nouvelle-Calédonie. */
      setSelectedCommunes(codes) {
        state.ncSelected = new Set(codes || []);
        refreshAll();
      },

      setTiles(enabled) {
        if (enabled && !tiles) {
          // Fond sombre d'Esri (sans clé API ; CARTO exige une clé depuis août 2026). Les noms de
          // villes sont dans une couche à part, posée au-dessus des départements colorés.
          if (!map.getPane('labels')) {
            const pane = map.createPane('labels');
            pane.style.zIndex = 450;
            pane.style.pointerEvents = 'none';
          }
          const esri = (name, opts) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${name}/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 16, maxZoom: 19, ...opts });
          tiles = L.layerGroup([
            esri('World_Dark_Gray_Base', { attribution: 'Fond de carte © Esri, HERE, Garmin, © OpenStreetMap' }),
            esri('World_Dark_Gray_Reference', { pane: 'labels' }),
            franceMask(),
          ]).addTo(map);
        } else if (!enabled && tiles) {
          map.removeLayer(tiles);
          tiles = null;
        }
        refreshAll();
      },

      /**
       * Centre la carte sur des départements (et un épicentre éventuel).
       * options.top : hauteur (px) cachée en haut de la carte, par exemple par le bandeau d'alerte.
       */
      focus(codes, { epicenter, top = 0 } = {}) {
        const wholeFrance = () => map.flyToBounds(FRANCE_BOUNDS, { duration: 0.8, maxZoom: 8 });
        if (!codes || !codes.length || codes.includes('ALL')) {
          // Toute la France : cadrée sur la carte entière, sans marge pour un bandeau d'alerte
          // (sinon le zoom demandé passerait sous le cadrage « France entière » et la carte
          // resterait dézoomée avec des marges vides après « J'ai compris »).
          wholeFrance();
          return;
        }
        const fly = { duration: 0.8, maxZoom: 8, paddingTopLeft: [20, top + 20], paddingBottomRight: [20, 20] };
        let bounds = null;
        for (const c of codes) {
          if (!layers[c]) continue;
          bounds = bounds ? bounds.extend(layers[c].getBounds()) : L.latLngBounds(layers[c].getBounds().getSouthWest(), layers[c].getBounds().getNorthEast());
        }
        if (epicenter) {
          const e = shown(epicenter.lat, epicenter.lon);
          bounds = bounds ? bounds.extend(e) : L.latLngBounds([e, e]);
        }
        if (!bounds) return;
        // Jamais plus dézoomé que la France entière : un ensemble de nombreux départements
        // (France métropolitaine, vigilance, alerte nationale) avec ses marges de cadrage
        // ferait sinon apparaître la France petite avec des vides autour, comme pour « ALL ».
        const padded = bounds.pad(0.25);
        const pad = L.point(20 + 20, (top + 20) + 20);
        if (map.getBoundsZoom(padded, false, pad) <= map.getBoundsZoom(FRANCE_BOUNDS)) {
          wholeFrance();
          return;
        }
        map.flyToBounds(padded, fly);
      },

      resetView() {
        map.flyToBounds(FRANCE_BOUNDS, { duration: 0.6 });
      },

      codes() {
        return Object.keys(layers);
      },

      invalidate() {
        map.invalidateSize();
        updateMinZoom();
      },

      geo,
    };
  }

  window.MAlertMap = { create };
})();
