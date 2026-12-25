/* M-Alert — son d'alerte.
 *
 * Sons (dossier web/sounds/) :
 *   information.mp3  information (niveau 1)
 *   eew.mp3          jaune et orange
 *   seisme-eew.mp3, seisme-eew2.mp3, seisme-leger.mp3
 *                    tremblements de terre (tous niveaux, majeure comprise), au choix de M-Alert
 *   rouge.mp3        rouge
 *   majeur.mp3       alertes majeures (même tsunami, crues…), sauf tremblement de terre
 *   tsunami.mp3      crues, pluie-inondation, tsunami et vagues-submersion (sauf en majeure)
 *   alerte-mobile.mp3 application mobile : alertes orange, rouges et majeures (sauf tremblement de terre)
 *   redirection.mp3   bouton « Redirection » : alerte d'urgence jouée dans OBS
 * Sons envoyés dans M-Alert-sender (.mp3) : « custom:<id> », lus sur le serveur (/api/sounds/<id>.mp3) ;
 * s'ils ne se chargent pas (hors ligne), le son d'origine est joué à la place.
 * Si un fichier manque ou ne peut pas être lu, une sirène synthétique est jouée.
 * Chaque son peut être remplacé par un autre et avoir son propre volume (réglages, configure()).
 */
(function () {
  'use strict';

  let ctx = null;
  let audioEl = null;
  let synthTimer = null;
  let synthNodes = [];
  let loopToken = 0;
  // Sons en cours (play et oneShot, Web Audio, <audio> ou sirène synthétique) : sert à savoir si
  // un son d'alerte n'est pas encore terminé avant d'en relancer un.
  const activeVoices = new Set();

  function audioContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  // Version web : les MP3 sont joués par Web Audio. Safari (iPhone, Mac) et parfois Firefox refusent
  // de lancer un élément <audio> sans clic de l'utilisateur, ce qui faisait jouer la sirène de
  // secours ; un contexte Web Audio débloqué une fois peut, lui, jouer à tout moment.
  // (Application de bureau : fichiers locaux, lus par l'élément <audio> qui y est autorisé.)
  const WEB = /^https?:$/.test(location.protocol);
  const buffers = new Map(); // nom du son -> Promise<AudioBuffer>
  let sources = [];

  // Serveur M-Alert (sons envoyés depuis le sender) : adresse donnée par l'application ; vide dans
  // l'incrustation OBS, servie par le serveur lui-même.
  let soundBase = '';
  function setServer(url) { soundBase = String(url || '').replace(/\/+$/, ''); }
  const isCustom = (f) => /^custom:[a-z0-9]{4,24}$/.test(String(f || ''));
  // Dossier des sons à côté de js/ (et non de la page) : l'incrustation OBS est dans obs/, où
  // « sounds/… » n'existe pas (le son de secours synthétique était joué à la place).
  const SOUND_DIR = (() => {
    try { return document.currentScript && document.currentScript.src ? new URL('../sounds/', document.currentScript.src).href : 'sounds/'; } catch (_) { return 'sounds/'; }
  })();
  const srcOf = (name) => (isCustom(name) ? `${soundBase}/api/sounds/${String(name).slice(7)}.mp3` : `${SOUND_DIR}${name}.mp3`);
  const playable = (f) => SOUND_FILES.includes(f) || isCustom(f);

  function loadBuffer(name) {
    if (!buffers.has(name)) {
      const c = audioContext();
      const p = fetch(srcOf(name))
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        // Forme à rappels : acceptée aussi par les anciennes versions de Safari.
        .then((data) => new Promise((resolve, reject) => c.decodeAudioData(data, resolve, reject)));
      p.catch(() => buffers.delete(name)); // nouvel essai la fois suivante
      buffers.set(name, p);
    }
    return buffers.get(name);
  }

  async function tryBuffer(name, volume, loop, token, fadeIn) {
    let buffer;
    try {
      buffer = await loadBuffer(name);
    } catch (_) {
      return null;
    }
    const c = audioContext();
    if (token !== loopToken || !c || c.state !== 'running') return null;
    const src = c.createBufferSource();
    const gain = c.createGain();
    src.buffer = buffer;
    src.loop = loop;
    gain.gain.value = volume;
    // Montée progressive : de 5 % au volume choisi en 6 secondes.
    if (fadeIn) {
      gain.gain.setValueAtTime(volume * 0.05, c.currentTime);
      gain.gain.linearRampToValueAtTime(volume, c.currentTime + 6);
    }
    src.connect(gain);
    gain.connect(c.destination);
    src.addEventListener('ended', () => activeVoices.delete(src), { once: true });
    activeVoices.add(src);
    src.start();
    sources.push(src, gain);
    return src;
  }

  // Débloque l'audio au premier geste de l'utilisateur (politique d'autoplay des navigateurs).
  function unlock() {
    const c = audioContext();
    if (c) {
      const b = c.createBuffer(1, 1, 22050);
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
      // Sons préchargés pour qu'une alerte sonne immédiatement.
      if (WEB) ['information', 'eew', 'rouge', 'majeur', 'tsunami', ...(MOBILE ? ['alerte-mobile'] : []), 'countdown', ...Object.values(QUAKE_SOUNDS)].forEach((n) => loadBuffer(n).catch(() => {}));
    }
  }

  // Vrai si le navigateur bloque encore le son (aucun geste de l'utilisateur depuis l'ouverture).
  function isLocked() {
    const c = audioContext();
    return !c || c.state !== 'running';
  }

  // Phénomènes météo liés à l'eau : pluie-inondation (2), crues (4), vagues-submersion (9).
  const WATER_PHENOMENA = [2, 4, 9, 12]; // pluie-inondation, crues, vagues-submersion, inondation

  // Sons des tremblements de terre (EEW, Earthquake Early Warning), choisis par M-Alert pour chaque alerte.
  const QUAKE_SOUNDS = { eew: 'seisme-eew', eew2: 'seisme-eew2', leger: 'seisme-leger' };

  // Réglages de l'utilisateur : { clé: { file, volume } }. Clés : information, eew, rouge, majeur,
  // tsunami, seisme (les trois sons de séisme), countdown. file vide : son par défaut ;
  // volume : de 0 à 1, multiplie le volume général.
  let custom = {};
  const SOUND_FILES = ['information', 'eew', 'rouge', 'majeur', 'tsunami', 'alerte-mobile', 'seisme-eew', 'seisme-eew2', 'seisme-leger', 'countdown', 'redirection'];
  // Application mobile (Android, iOS) : son d'alerte mobile pour l'orange, le rouge et le majeur.
  const MOBILE = /\bmobile-app\b/.test(document.documentElement.className) || Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  function configure(map) {
    custom = map && typeof map === 'object' ? map : {};
  }

  // Sons par défaut choisis dans M-Alert-sender (même forme) : appliqués là où l'utilisateur a gardé
  // « Par défaut » (son) ou n'a pas changé le volume.
  let defaults = {};
  function setDefaults(map) {
    defaults = map && typeof map === 'object' ? map : {};
  }

  function soundKey(name) {
    return String(name).startsWith('seisme-') ? 'seisme' : name;
  }

  /** Son réellement joué pour un son par défaut, et son volume relatif. */
  function resolve(name) {
    const c = custom[soundKey(name)] || {};
    const d = defaults[soundKey(name)] || {};
    const file = playable(c.file) ? c.file : playable(d.file) ? d.file : name;
    const vol = (x) => (x && x.volume !== null && x.volume !== '' && x.volume !== undefined && Number.isFinite(Number(x.volume)) ? Math.max(0, Math.min(1, Number(x.volume))) : null);
    // Volume de l'utilisateur s'il l'a changé (≠ 100 %), sinon celui du sender, sinon 100 %.
    const volume = vol(c) != null && vol(c) !== 1 ? vol(c) : vol(d) != null ? vol(d) : 1;
    return { file, volume };
  }

  /** Fichier son d'une alerte (ou d'un simple niveau). */
  function soundFile(alert) {
    if (alert.sound && SOUND_FILES.includes(alert.sound)) return alert.sound; // son imposé (alerte annulée)
    const level = alert.level;
    const category = alert.category || 'meteo';
    // Alerte mobile demandée dans M-Alert-sender : son d'alerte mobile, quel que soit le niveau.
    if (MOBILE && alert.mobileAlert) return 'alerte-mobile';
    // Séisme : son choisi (EEW par défaut), quel que soit le niveau.
    if (category === 'seisme') return QUAKE_SOUNDS[alert.quakeSound] || QUAKE_SOUNDS.eew;
    if (MOBILE && level >= 3) return 'alerte-mobile';
    // Missile : son de la vigilance rouge, quel que soit le niveau.
    if (category === 'missile') return 'rouge';
    if (level >= 5) return 'majeur';
    if (category === 'tsunami' || (category === 'meteo' && WATER_PHENOMENA.includes(Number(alert.phenomenon)))) return 'tsunami';
    if (level === 4) return 'rouge';
    if (level >= 2) return 'eew';
    return 'information';
  }

  // Tous les sons créés : stop() les coupe tous, même ceux que le navigateur démarrerait en retard
  // (son d'abord bloqué puis relancé après un clic, chargement lent sur mobile…).
  const liveAudio = new Set();

  function silence(a) {
    a.loop = false;
    a.pause();
    liveAudio.delete(a);
    activeVoices.delete(a);
  }

  function tryFile(src, volume, loop, token) {
    return new Promise((resolve) => {
      const a = new Audio(src);
      a.volume = volume;
      a.loop = loop;
      liveAudio.add(a);
      activeVoices.add(a);
      a.addEventListener('ended', () => { liveAudio.delete(a); activeVoices.delete(a); if (audioEl === a) audioEl = null; }, { once: true });
      // Un son d'une alerte déjà coupée ne doit jamais se (re)mettre à jouer.
      a.addEventListener('play', () => { if (token !== loopToken) silence(a); });
      a.addEventListener('error', () => { silence(a); resolve(null); }, { once: true });
      a.play().then(() => resolve(a)).catch(() => { silence(a); resolve(null); });
    });
  }

  // Sirène synthétique : motifs différents selon le niveau.
  function synth(level, volume) {
    const c = audioContext();
    if (!c) return 0;
    const t0 = c.currentTime + 0.05;
    const gain = c.createGain();
    gain.gain.value = 0;
    gain.connect(c.destination);
    synthNodes.push(gain);

    const beep = (start, dur, freq, type = 'sine') => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq, start);
      o.connect(gain);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume * 0.5, start + 0.02);
      gain.gain.setValueAtTime(volume * 0.5, start + dur - 0.03);
      gain.gain.linearRampToValueAtTime(0, start + dur);
      o.addEventListener('ended', () => activeVoices.delete(o), { once: true });
      activeVoices.add(o);
      o.start(start);
      o.stop(start + dur);
      synthNodes.push(o);
    };

    if (level <= 1) {
      beep(t0, 0.18, 880);
      beep(t0 + 0.28, 0.25, 1175);
      return 0.7;
    }
    if (level === 2) {
      for (let i = 0; i < 3; i++) beep(t0 + i * 0.4, 0.25, 988, 'triangle');
      return 1.4;
    }
    // Orange / rouge / majeure : sirène montante-descendante, de plus en plus rapide et aiguë.
    const siren = {
      3: { dur: 3, type: 'square', sweep: 0.75, low: 650, high: 1000 },
      4: { dur: 4, type: 'sawtooth', sweep: 0.5, low: 600, high: 1300 },
      5: { dur: 5, type: 'sawtooth', sweep: 0.3, low: 700, high: 1600 },
    }[Math.min(level, 5)];
    const dur = siren.dur;
    const o = c.createOscillator();
    o.type = siren.type;
    for (let t = 0; t < dur; t += siren.sweep) {
      o.frequency.setValueAtTime(siren.low, t0 + t);
      o.frequency.linearRampToValueAtTime(siren.high, t0 + t + siren.sweep / 2);
      o.frequency.linearRampToValueAtTime(siren.low, t0 + t + siren.sweep);
    }
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2500;
    o.connect(filter);
    filter.connect(gain);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(volume * 0.25, t0 + 0.05);
    gain.gain.setValueAtTime(volume * 0.25, t0 + dur - 0.1);
    gain.gain.linearRampToValueAtTime(0, t0 + dur);
    o.addEventListener('ended', () => activeVoices.delete(o), { once: true });
    activeVoices.add(o);
    o.start(t0);
    o.stop(t0 + dur);
    synthNodes.push(o, filter);
    return dur + 0.2;
  }

  function stop() {
    loopToken++;
    clearTimeout(synthTimer);
    synthTimer = null;
    audioEl = null;
    for (const a of [...liveAudio]) silence(a);
    for (const n of sources) {
      activeVoices.delete(n);
      try {
        if (n.stop) n.stop();
        n.disconnect();
      } catch (_) { /* déjà arrêté */ }
    }
    sources = [];
    for (const n of synthNodes) {
      activeVoices.delete(n);
      try {
        if (n.stop) n.stop();
        n.disconnect();
      } catch (_) { /* déjà arrêté */ }
    }
    synthNodes = [];
  }

  /**
   * Joue le son d'alerte.
   * @param {number|{level: number, category?: string, phenomenon?: number}} what niveau (1 à 5) ou alerte
   * @param {{volume?: number, loop?: boolean, maxSeconds?: number, untilStopped?: boolean, file?: string}} opts
   *   untilStopped : la répétition ne s'arrête qu'avec stop() (pas de limite de durée)
   *   file : fichier à jouer tel quel (essai d'un son dans les réglages), sans les réglages des sons
   */
  async function play(what, opts = {}) {
    stop();
    const alert = typeof what === 'object' && what ? what : { level: Number(what) };
    const level = Math.max(1, Math.min(5, Number(alert.level) || 1));
    const token = loopToken;
    const natural = soundFile({ ...alert, level });
    const chosen = opts.file && playable(opts.file) ? { file: opts.file, volume: 1 } : resolve(natural);
    const volume = Math.max(0, Math.min(1, opts.volume == null ? 0.8 : opts.volume)) * chosen.volume;
    const loop = Boolean(opts.loop);
    const maxMs = opts.untilStopped ? Infinity : (opts.maxSeconds || 120) * 1000;

    const name = chosen.file;
    if (WEB) {
      // Au premier clic, le déblocage du son prend un instant : on l'attend un peu.
      const c = audioContext();
      if (c && c.state !== 'running') await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
      if (token !== loopToken) return;
    }
    // Son envoyé depuis le sender introuvable (hors ligne…) : son d'origine de l'alerte ensuite.
    const names = isCustom(name) ? [name, SOUND_FILES.includes(natural) ? natural : 'eew'] : [name];
    // Web, son débloqué : Web Audio.
    if (WEB && !isLocked()) {
      for (const n of names) {
        const s = await tryBuffer(n, volume, loop, token, opts.fadeIn);
        if (token !== loopToken) return;
        if (s) {
          if (loop && Number.isFinite(maxMs)) synthTimer = setTimeout(stop, maxMs);
          return;
        }
      }
    }

    for (const src of names.map(srcOf)) {
      const a = await tryFile(src, volume, loop, token);
      if (token !== loopToken) {
        if (a) silence(a);
        return;
      }
      if (a) {
        audioEl = a;
        if (loop && Number.isFinite(maxMs)) synthTimer = setTimeout(stop, maxMs);
        return;
      }
    }

    const started = Date.now();
    const again = () => {
      if (token !== loopToken) return;
      // Son encore bloqué par le navigateur : ne pas empiler des sirènes qui partiraient toutes
      // d'un coup au premier clic.
      if (isLocked()) return;
      const d = synth(level, volume);
      if (loop && Date.now() - started < maxMs) synthTimer = setTimeout(again, d * 1000 + 600);
    };
    again();
  }

  /**
   * Son court joué une fois (bip du compte à rebours des ondes sismiques), en plus du son d'alerte
   * en cours : il ne l'interrompt pas et stop() ne le concerne pas.
   */
  async function oneShot(name, volume = 0.8) {
    const natural = name;
    const chosen = resolve(name);
    name = chosen.file;
    volume *= chosen.volume;
    if (WEB && !isLocked()) {
      try {
        const buffer = await loadBuffer(name);
        const c = audioContext();
        if (c && c.state === 'running') {
          const src = c.createBufferSource();
          const gain = c.createGain();
          src.buffer = buffer;
          gain.gain.value = volume;
          src.connect(gain);
          gain.connect(c.destination);
          src.addEventListener('ended', () => activeVoices.delete(src), { once: true });
          activeVoices.add(src);
          src.start();
          return;
        }
      } catch (_) { /* repli sur <audio> */ }
    }
    for (const n of isCustom(name) ? [name, natural] : [name]) {
      const a = new Audio(srcOf(n));
      try {
        a.volume = volume;
        const done = () => activeVoices.delete(a);
        a.addEventListener('ended', done, { once: true });
        a.addEventListener('error', done, { once: true });
        activeVoices.add(a);
        await a.play();
        return;
      } catch (_) { activeVoices.delete(a); /* son bloqué par le navigateur, ou introuvable : son suivant */ }
    }
  }

  /** Vrai si un son joué par play() ou oneShot() n'est pas encore terminé. */
  const isPlaying = () => activeVoices.size > 0 || Boolean(synthTimer);

  window.MAlertSound = { play, stop, unlock, isLocked, isPlaying, soundFile, oneShot, configure, setDefaults, setServer, resolve, isCustom, SOUND_FILES };
})();
