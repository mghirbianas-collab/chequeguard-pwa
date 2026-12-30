import { parseChequeText, runImageOCR, renderSampleChequeCanvas } from './ocr.js';
import { LiveQRScanner, detectQRFromSource, parseQRPayload } from './qr.js';
import {
  localGetBanques,
  localAddBanque,
  localGetAgences,
  localAddAgence,
  localGetCheques,
  localGetAlertes,
  localCreateCheque,
  localDeleteCheque
} from './local-db.js';

// --- État global de l'application ---
const state = {
  banques: [],
  agences: [],
  cheques: [],
  alertes: [],
  banqueDepot: 'UBCI',
  sourceOCR: 'SAISIE_MANUELLE',
  offlineMode: false,
  deferredInstallPrompt: null,
  lastModalJson: null,
  qrScanner: null
};

// --- Utilitaires dates & formatage ---
function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function addDaysISO(days) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function nowTimestamp() {
  const now = new Date();
  return `${todayISO()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
}

function computeDaysRemaining(dateISO) {
  if (!dateISO) return null;
  const today = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${dateISO}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function fmtDT(val) {
  const n = Number(val);
  return Number.isFinite(n) ? `${n.toFixed(3)} DT` : '—';
}

function roundTND(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 1000) / 1000 : 0;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// --- Son d'alerte discret (Web Audio API) ---
function playAlertTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [520, 380].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.2);
    });
  } catch {
    // Ignore si l'audio est bloqué par le navigateur
  }
}

// --- Notifications PWA ---
function triggerBrowserNotification(title, body) {
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title, {
      body,
      icon: '/icons/icon-192.png',
      tag: 'chequeguard-alert'
    });
  }
}

// --- Toast ---
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

// --- Modale ---
function openModal({ title, variant = '', bodyHtml, jsonObject = null }) {
  state.lastModalJson = jsonObject;
  const head = document.getElementById('modal-head');
  head.className = `modal-head ${variant}`;
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal-copy-btn').hidden = !jsonObject;
  document.getElementById('result-modal').classList.add('open');
}

function closeModal() {
  document.getElementById('result-modal').classList.remove('open');
}

// --- Navigation par onglets ---
function switchView(viewName) {
  if (viewName !== 'scanner') {
    stopLiveQR();
  }
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
}

// --- API Helper ---
// --- API Helper (SQLite local OU base relationnelle navigateur sur GitHub Pages) ---
function localApiDispatch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};

  if (url === '/api/banques' && method === 'GET') return localGetBanques();
  if (url === '/api/banques' && method === 'POST') return localAddBanque(body);
  if (url.startsWith('/api/agences') && method === 'GET') return localGetAgences();
  if (url === '/api/agences' && method === 'POST') return localAddAgence(body);
  if (url === '/api/cheques' && method === 'GET') return localGetCheques();
  if (url === '/api/cheques' && method === 'POST') return localCreateCheque(body);
  if (url.startsWith('/api/cheques/') && method === 'DELETE') {
    const id = url.split('/').pop();
    return localDeleteCheque(id);
  }
  if (url === '/api/alertes' && method === 'GET') return localGetAlertes();
  throw new Error(`Opération locale non supportée : ${method} ${url}`);
}

async function apiFetch(url, options = {}) {
  if (state.offlineMode) {
    return localApiDispatch(url, options);
  }
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (res.status === 404 || res.status === 405 || res.status === 503) {
    // Hébergement statique type GitHub Pages : bascule transparente vers local-db.js
    setConnectionStatus(false);
    return localApiDispatch(url, options);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur serveur (${res.status})`);
  return data;
}

function setConnectionStatus(serverOnline) {
  state.offlineMode = !serverOnline;
  const pill = document.getElementById('connection-status');
  pill.classList.remove('offline');
  pill.innerHTML = serverOnline
    ? '<span class="status-dot"></span> SQLite actif'
    : '<span class="status-dot"></span> Mode autonome (PWA)';
}

// --- Chargement initial des données ---
async function loadAllData() {
  if (!state.offlineMode) {
    try {
      const [banques, agences, cheques, alertes, schemaRes] = await Promise.all([
        fetch('/api/banques').then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch('/api/agences').then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch('/api/cheques').then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch('/api/alertes').then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch('/api/schema').then((r) => (r.ok ? r.json() : Promise.reject()))
      ]);
      state.banques = banques;
      state.agences = agences;
      state.cheques = cheques;
      state.alertes = alertes;
      setConnectionStatus(true);
      document.getElementById('sql-schema-view').textContent = schemaRes.schema;
    } catch {
      setConnectionStatus(false);
    }
  }

  if (state.offlineMode) {
    state.banques = localGetBanques();
    state.agences = localGetAgences();
    state.cheques = localGetCheques();
    state.alertes = localGetAlertes();
    const schemaEl = document.getElementById('sql-schema-view');
    if (schemaEl.textContent.includes('Chargement')) {
      fetch('./schema.sql')
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => {
          if (txt) schemaEl.textContent = txt;
        })
        .catch(() => {});
    }
  }

  populateBankSelects();
  renderDatabaseTables();
  renderHistory();
  renderAlerts();
  updateLiveEvaluation();
}

// --- Remplissage des selects banques / agences ---
function populateBankSelects(selectedBank = null, selectedAgency = null) {
  const bankSel = document.getElementById('input-banque');
  const newAgencyBankSel = document.getElementById('new-agence-banque');
  const prevBank = selectedBank || bankSel.value || (state.banques[0]?.code_banque ?? '');

  bankSel.innerHTML = state.banques
    .map(
      (b) =>
        `<option value="${escapeHtml(b.code_banque)}">${escapeHtml(b.code_banque)} — ${escapeHtml(b.sigle)} (${escapeHtml(b.nom_banque)})</option>`
    )
    .join('');

  newAgencyBankSel.innerHTML = state.banques
    .map((b) => `<option value="${escapeHtml(b.code_banque)}">${escapeHtml(b.code_banque)} — ${escapeHtml(b.sigle)}</option>`)
    .join('');

  if (state.banques.some((b) => b.code_banque === prevBank)) {
    bankSel.value = prevBank;
  }

  populateAgencySelect(bankSel.value, selectedAgency);
}

function populateAgencySelect(codeBanque, selectedAgency = null) {
  const agencySel = document.getElementById('input-agence');
  const filtered = state.agences.filter((a) => a.code_banque === codeBanque);
  if (filtered.length === 0) {
    agencySel.innerHTML = '<option value="">Aucune agence enregistrée</option>';
    return;
  }
  agencySel.innerHTML = filtered
    .map(
      (a) =>
        `<option value="${escapeHtml(a.code_agence)}">${escapeHtml(a.code_agence)} — ${escapeHtml(a.nom_agence)}</option>`
    )
    .join('');

  if (selectedAgency && filtered.some((a) => a.code_agence === selectedAgency)) {
    agencySel.value = selectedAgency;
  }
}

function autoAssignDepositBank(codeBanque) {
  const bank = state.banques.find((b) => b.code_banque === codeBanque);
  const hint = document.getElementById('depot-hint');
  if (bank?.sigle === 'UIB') {
    setDepositBank('UIB');
    hint.textContent = 'Attribution automatique : chèque UIB orienté vers dépôt UIB.';
  } else if (bank?.sigle === 'UBCI') {
    setDepositBank('UBCI');
    hint.textContent = 'Attribution automatique : chèque UBCI orienté vers dépôt UBCI.';
  } else {
    setDepositBank('UBCI');
    hint.textContent = 'Compensation standard : UBCI proposé par défaut (modifiable vers UIB).';
  }
}

function setDepositBank(depot) {
  state.banqueDepot = depot === 'UIB' ? 'UIB' : 'UBCI';
  document.getElementById('depot-ubci').classList.toggle('active', state.banqueDepot === 'UBCI');
  document.getElementById('depot-uib').classList.toggle('active', state.banqueDepot === 'UIB');
  updateLiveEvaluation();
}

// --- Construction du dictionnaire JSON exact ---
function buildJsonDictionary() {
  const codeBanque = document.getElementById('input-banque').value || '';
  const codeAgence = document.getElementById('input-agence').value || '';
  const bank = state.banques.find((b) => b.code_banque === codeBanque);
  const agency = state.agences.find((a) => a.code_banque === codeBanque && a.code_agence === codeAgence);
  const maxVal = roundTND(document.getElementById('input-montant-max').value);
  const saisiVal = roundTND(document.getElementById('input-montant-saisi').value);
  const echeance = document.getElementById('input-date-echeance').value || '';

  return {
    banque: codeBanque,
    'nom de la banque': bank ? bank.nom_banque : '',
    agence: codeAgence,
    "nom de l'agence": agency ? agency.nom_agence : '',
    montant: maxVal,
    'montant saisi': saisiVal,
    "date d'échéance": echeance,
    'banque de dépôt': state.banqueDepot,
    date: nowTimestamp()
  };
}

// --- Évaluation temps réel des règles ---
function updateLiveEvaluation() {
  const maxInput = document.getElementById('input-montant-max');
  const saisiInput = document.getElementById('input-montant-saisi');
  const dateInput = document.getElementById('input-date-echeance');
  const marge = Number(document.getElementById('input-marge').value || 3);

  const maxVal = Number(maxInput.value);
  const saisiVal = Number(saisiInput.value);
  const echeance = dateInput.value;
  const joursRestants = computeDaysRemaining(echeance);

  const checkAmountEl = document.getElementById('check-amount');
  const checkDateEl = document.getElementById('check-date');
  const verdictPill = document.getElementById('live-verdict-pill');
  const submitBtn = document.getElementById('btn-submit-cheque');

  let amountOk = null;
  if (maxInput.value !== '' && saisiInput.value !== '' && saisiVal > 0) {
    amountOk = saisiVal <= maxVal;
    saisiInput.classList.toggle('input-error', !amountOk);
    checkAmountEl.className = `check-row ${amountOk ? 'ok' : 'fail'}`;
    checkAmountEl.innerHTML = amountOk
      ? `<span>Montant saisi (${fmtDT(saisiVal)}) &le; montant max (${fmtDT(maxVal)})</span><span class="check-tag">Conforme</span>`
      : `<span>Dépassement : ${fmtDT(saisiVal)} &gt; ${fmtDT(maxVal)} (+${fmtDT(saisiVal - maxVal)})</span><span class="check-tag">Rejet</span>`;
  } else {
    saisiInput.classList.remove('input-error');
    checkAmountEl.className = 'check-row';
    checkAmountEl.innerHTML = `<span>Vérification : <code>montant_saisi &lt;= montant_max</code></span><span class="check-tag">En attente</span>`;
  }

  let dateOk = null;
  if (echeance && joursRestants !== null) {
    dateOk = joursRestants >= marge;
    dateInput.classList.toggle('input-error', !dateOk);
    checkDateEl.className = `check-row ${dateOk ? 'ok' : 'fail'}`;
    if (joursRestants < 0) {
      checkDateEl.innerHTML = `<span>Échéance expirée depuis ${Math.abs(joursRestants)} jour(s)</span><span class="check-tag">Rejet</span>`;
    } else if (!dateOk) {
      checkDateEl.innerHTML = `<span>Marge insuffisante : ${joursRestants} j restant(s) (&lt; ${marge} j requis)</span><span class="check-tag">Rejet</span>`;
    } else {
      checkDateEl.innerHTML = `<span>Marge de sécurité respectée : ${joursRestants} j restant(s) (&ge; ${marge} j)</span><span class="check-tag">Conforme</span>`;
    }
  } else {
    dateInput.classList.remove('input-error');
    checkDateEl.className = 'check-row';
    checkDateEl.innerHTML = `<span>Marge de sécurité requise : ${marge} jours avant échéance</span><span class="check-tag">En attente</span>`;
  }

  if (amountOk === false || dateOk === false) {
    verdictPill.className = 'pill pill-err';
    verdictPill.textContent = 'Rejet & alerte prévus';
    submitBtn.textContent = 'Enregistrer le rejet et envoyer l\'alerte';
  } else if (amountOk === true && dateOk === true) {
    verdictPill.className = 'pill pill-ok';
    verdictPill.textContent = 'Conforme — Approuvé';
    submitBtn.textContent = 'Valider et enregistrer le chèque';
  } else {
    verdictPill.className = 'pill pill-bank';
    verdictPill.textContent = 'Saisie en cours';
    submitBtn.textContent = 'Valider et enregistrer le chèque';
  }

  const dict = buildJsonDictionary();
  document.getElementById('live-json-output').textContent = JSON.stringify(dict, null, 2);
}

// --- Chargement des spécimens de chèque ---
function getSamples() {
  return {
    valid_biat: {
      code_banque: '08',
      code_agence: '045',
      bankSigle: 'BIAT',
      bankName: 'Banque Internationale Arabe de Tunisie',
      agencyName: 'Agence Tunis Centre - Av. Habib Bourguiba',
      chequeNumber: '4829104',
      ribTail: '0012345678 90',
      beneficiaire: 'STE TUNISIENNE DE LOGISTIQUE SARL',
      montant_max: 5000.0,
      montant_saisi: 3250.5,
      date_echeance: addDaysISO(14),
      depot: 'UBCI',
      accentColor: '#0B4F6C'
    },
    valid_uib: {
      code_banque: '12',
      code_agence: '027',
      bankSigle: 'UIB',
      bankName: 'Union Internationale de Banques',
      agencyName: 'Agence La Marsa Plage',
      chequeNumber: '7712039',
      ribTail: '0045678912 44',
      beneficiaire: 'CABINET EXPERTISE & CONSEIL',
      montant_max: 2500.0,
      montant_saisi: 1800.0,
      date_echeance: addDaysISO(5),
      depot: 'UIB',
      accentColor: '#B91C1C'
    },
    reject_amount: {
      code_banque: '04',
      code_agence: '009',
      bankSigle: 'ATTIJARI',
      bankName: 'Attijari Bank Tunisie',
      agencyName: 'Agence Centre Urbain Nord',
      chequeNumber: '3109452',
      ribTail: '0089012345 12',
      beneficiaire: 'FOURNISSEUR INDUSTRIEL NORD',
      montant_max: 2000.0,
      montant_saisi: 2850.0,
      date_echeance: addDaysISO(10),
      depot: 'UBCI',
      accentColor: '#C2410C',
      badgeText: 'MONTANT > PLAFOND',
      badgeColor: '#B91C1C'
    },
    reject_date: {
      code_banque: '03',
      code_agence: '015',
      bankSigle: 'BNA',
      bankName: 'Banque Nationale Agricole',
      agencyName: 'Agence Tunis Mohamed V',
      chequeNumber: '6052188',
      ribTail: '0023456789 55',
      beneficiaire: 'AGRO DISTRIB TUNISIE',
      montant_max: 4000.0,
      montant_saisi: 1200.0,
      date_echeance: addDaysISO(1),
      depot: 'UIB',
      isDateBad: true,
      accentColor: '#0F766E',
      badgeText: 'MARGE < 3 JOURS',
      badgeColor: '#B91C1C'
    }
  };
}

function loadSampleCheque(sampleKey) {
  const sample = getSamples()[sampleKey];
  if (!sample) return;

  const canvas = renderSampleChequeCanvas(sample);
  const previewCanvas = document.getElementById('preview-canvas');
  previewCanvas.width = canvas.width;
  previewCanvas.height = canvas.height;
  previewCanvas.getContext('2d').drawImage(canvas, 0, 0);

  document.getElementById('preview-empty').hidden = true;
  document.getElementById('preview-img').hidden = true;
  previewCanvas.hidden = false;

  const overlay = document.getElementById('scan-overlay');
  const statusEl = document.getElementById('scan-status');
  overlay.classList.add('active');
  statusEl.textContent = 'Lecture OCR du spécimen…';

  setTimeout(() => {
    overlay.classList.remove('active');
    const rawText = [
      `${sample.bankSigle} - ${sample.bankName}`,
      `RIB : ${sample.code_banque} ${sample.code_agence} ${sample.ribTail}`,
      `PLAFOND : ${sample.montant_max.toFixed(3)} DT`,
      `MONTANT : ${sample.montant_saisi.toFixed(3)} DT`,
      `ECHEANCE : ${sample.date_echeance}`
    ].join('\n');

    document.getElementById('ocr-raw-text').value = rawText;
    document.getElementById('ocr-confidence').textContent = 'OCR 98%';
    state.sourceOCR = `SPECIMEN_OCR (${sample.bankSigle})`;

    populateBankSelects(sample.code_banque, sample.code_agence);
    document.getElementById('input-montant-max').value = sample.montant_max.toFixed(3);
    document.getElementById('input-montant-saisi').value = sample.montant_saisi.toFixed(3);
    document.getElementById('input-date-echeance').value = sample.date_echeance;
    setDepositBank(sample.depot);
    updateLiveEvaluation();
    showToast(`Spécimen ${sample.bankSigle} chargé et analysé par OCR.`, 'success');
  }, 550);
}

// --- Caméra QR Code en direct (smartphone & webcam PC) ---
function playSuccessTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // Ignore
  }
}

function stopLiveQR() {
  if (state.qrScanner) {
    state.qrScanner.stop();
  }
  const video = document.getElementById('qr-video');
  const hud = document.getElementById('qr-hud');
  if (video) video.hidden = true;
  if (hud) hud.hidden = true;
}

async function startLiveQR() {
  const video = document.getElementById('qr-video');
  const hud = document.getElementById('qr-hud');
  const statusEl = document.getElementById('qr-status');
  const previewEmpty = document.getElementById('preview-empty');
  const previewImg = document.getElementById('preview-img');
  const previewCanvas = document.getElementById('preview-canvas');

  if (!state.qrScanner) {
    state.qrScanner = new LiveQRScanner(video, {
      onStatus: (msg) => { statusEl.textContent = msg; },
      onResult: (rawValue) => {
        if (navigator.vibrate) navigator.vibrate(80);
        playSuccessTone();
        stopLiveQR();
        previewEmpty.hidden = false;
        previewEmpty.innerHTML = 'QR Code lu avec succès. Vérifiez ou complétez les champs à droite.';
        applyQRPayload(rawValue, 'CAMERA_QR');
      },
      onError: () => {}
    });
  }

  previewEmpty.hidden = true;
  previewImg.hidden = true;
  previewCanvas.hidden = true;
  video.hidden = false;
  hud.hidden = false;

  try {
    await state.qrScanner.start('environment');
  } catch (err) {
    stopLiveQR();
    previewEmpty.hidden = false;
    showToast(err.message, 'error');
  }
}

function applyQRPayload(rawValue, source = 'QR_CODE') {
  const parsed = parseQRPayload(rawValue);
  document.getElementById('ocr-raw-text').value = rawValue;
  document.getElementById('ocr-confidence').textContent = 'QR Code 100%';
  state.sourceOCR = source;

  if (parsed.code_banque) {
    populateBankSelects(parsed.code_banque, parsed.code_agence || null);
    if (parsed.banque_depot) setDepositBank(parsed.banque_depot);
    else autoAssignDepositBank(parsed.code_banque);
  } else if (parsed.banque_depot) {
    setDepositBank(parsed.banque_depot);
  }

  if (parsed.montant_max !== null) {
    document.getElementById('input-montant-max').value = parsed.montant_max.toFixed(3);
  }
  if (parsed.montant_saisi !== null) {
    document.getElementById('input-montant-saisi').value = parsed.montant_saisi.toFixed(3);
  }
  if (parsed.date_echeance) {
    document.getElementById('input-date-echeance').value = parsed.date_echeance;
  }

  updateLiveEvaluation();
  showToast('QR Code scanné et analysé ! Vérifiez les données avant validation.', 'success');
}

// --- Traitement d'une image réelle importée (QR Code prioritaire puis OCR) ---
async function handleImageFile(file) {
  stopLiveQR();
  if (!file || !file.type.startsWith('image/')) {
    showToast('Veuillez sélectionner une image valide (PNG, JPG, WebP).', 'error');
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const dataUrl = e.target.result;
    const img = document.getElementById('preview-img');
    img.src = dataUrl;
    img.hidden = false;
    document.getElementById('preview-empty').hidden = true;
    document.getElementById('preview-canvas').hidden = true;

    const overlay = document.getElementById('scan-overlay');
    const statusEl = document.getElementById('scan-status');
    overlay.classList.add('active');
    statusEl.textContent = 'Recherche d\'un QR Code sur le chèque…';

    // Attendre le chargement de l'image pour le détecteur QR
    await new Promise((resolve) => {
      if (img.complete) return resolve();
      img.onload = () => resolve();
      img.onerror = () => resolve();
    });

    try {
      const qrValue = await detectQRFromSource(img);
      if (qrValue) {
        playSuccessTone();
        applyQRPayload(qrValue, 'IMAGE_QR');
        overlay.classList.remove('active');
        return;
      }
    } catch {
      // Fallback silencieux vers Tesseract OCR
    }

    statusEl.textContent = 'Aucun QR détecté — lancement OCR…';
    try {
      const { rawText, confidence, parsed } = await runImageOCR(dataUrl, ({ label }) => {
        statusEl.textContent = label;
      });
      document.getElementById('ocr-raw-text').value = rawText;
      document.getElementById('ocr-confidence').textContent = `OCR ${confidence}%`;
      state.sourceOCR = 'TESSERACT_OCR';
      applyParsedOcrFields(parsed);
      showToast('Analyse OCR terminée. Vérifiez les champs extraits.', 'success');
    } catch (err) {
      document.getElementById('ocr-confidence').textContent = 'OCR manuel';
      showToast(`OCR automatique indisponible (${err.message}). Saisissez ou collez le texte QR/OCR.`, 'error');
    } finally {
      overlay.classList.remove('active');
    }
  };
  reader.readAsDataURL(file);
}

function applyParsedOcrFields(parsed) {
  if (parsed.code_banque) {
    populateBankSelects(parsed.code_banque, parsed.code_agence || null);
    autoAssignDepositBank(parsed.code_banque);
  }
  if (parsed.montant_max !== null) {
    document.getElementById('input-montant-max').value = parsed.montant_max.toFixed(3);
  }
  if (parsed.montant_saisi !== null) {
    document.getElementById('input-montant-saisi').value = parsed.montant_saisi.toFixed(3);
  }
  if (parsed.date_echeance) {
    document.getElementById('input-date-echeance').value = parsed.date_echeance;
  }
  updateLiveEvaluation();
}

// --- Soumission & enregistrement du chèque ---
async function submitCheque(e) {
  e.preventDefault();
  const payload = {
    code_banque: document.getElementById('input-banque').value,
    code_agence: document.getElementById('input-agence').value,
    montant_max: Number(document.getElementById('input-montant-max').value),
    montant_saisi: Number(document.getElementById('input-montant-saisi').value),
    date_echeance: document.getElementById('input-date-echeance').value,
    marge_securite_jours: Number(document.getElementById('input-marge').value || 3),
    banque_depot: state.banqueDepot,
    source_ocr: state.sourceOCR,
    texte_ocr_brut: document.getElementById('ocr-raw-text').value
  };

  if (!payload.code_banque || !payload.code_agence || !payload.date_echeance || !(payload.montant_saisi > 0)) {
    showToast('Veuillez renseigner tous les champs obligatoires du chèque.', 'error');
    return;
  }

  const btn = document.getElementById('btn-submit-cheque');
  btn.disabled = true;

  try {
    const res = await apiFetch('/api/cheques', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    const { cheque, anomalies, alerte } = res;
    const dict = cheque.resultat_dict;
    await loadAllData();

    if (cheque.statut === 'REJETÉ') {
      playAlertTone();
      triggerBrowserNotification('Chèque rejeté — Alerte ChequeGuard', alerte?.message || cheque.motif_rejet);
      showToast('Opération rejetée et alerte critique envoyée.', 'error');
      openModal({
        title: 'OPÉRATION REJETÉE — ALERTE ENVOYÉE',
        variant: 'danger',
        jsonObject: dict,
        bodyHtml: `
          <p style="margin-top:0;color:var(--err);font-weight:600;">Ce chèque a été automatiquement bloqué avant dépôt.</p>
          <ul style="padding-left:18px;margin:10px 0 14px;color:var(--ink-primary);">
            ${anomalies.map((a) => `<li style="margin-bottom:6px;">${escapeHtml(a)}</li>`).join('')}
          </ul>
          <p style="font-size:12.5px;color:var(--ink-secondary);margin-bottom:10px;">
            <strong>Canal d'alerte :</strong> ${escapeHtml(alerte?.canal || 'APPLICATION + NOTIFICATION')}
          </p>
          <pre class="json-pre" style="border-radius:8px;max-height:220px;">${escapeHtml(JSON.stringify(dict, null, 2))}</pre>
        `
      });
    } else {
      showToast(`Chèque approuvé et orienté vers ${cheque.banque_depot}.`, 'success');
      openModal({
        title: 'CHÈQUE APPROUVÉ ET ENREGISTRÉ',
        variant: 'success',
        jsonObject: dict,
        bodyHtml: `
          <p style="margin-top:0;">Le chèque est conforme au plafond et à la marge de sécurité (${cheque.jours_restants} j restants). Dépôt attribué à <strong>${escapeHtml(cheque.banque_depot)}</strong>.</p>
          <pre class="json-pre" style="border-radius:8px;max-height:240px;">${escapeHtml(JSON.stringify(dict, null, 2))}</pre>
        `
      });
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

// --- Rendu Historique & Statistiques ---
function renderHistory() {
  const filterStatut = document.getElementById('filter-statut').value;
  const filterDepot = document.getElementById('filter-depot').value;

  const total = state.cheques.length;
  const approved = state.cheques.filter((c) => c.statut === 'APPROUVÉ');
  const rejected = state.cheques.filter((c) => c.statut === 'REJETÉ');
  const volume = approved.reduce((sum, c) => sum + Number(c.montant_saisi || 0), 0);

  document.getElementById('stat-total').textContent = total;
  document.getElementById('stat-approved').textContent = approved.length;
  document.getElementById('stat-rejected').textContent = rejected.length;
  document.getElementById('stat-volume').textContent = volume.toFixed(3);

  const filtered = state.cheques.filter((c) => {
    if (filterStatut && c.statut !== filterStatut) return false;
    if (filterDepot && c.banque_depot !== filterDepot) return false;
    return true;
  });

  document.getElementById('history-count').textContent = `${filtered.length} résultat(s)`;
  const tbody = document.getElementById('history-tbody');

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-state">Aucun chèque enregistré pour ce filtre.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((c) => {
      const statusPill =
        c.statut === 'APPROUVÉ'
          ? '<span class="pill pill-ok">APPROUVÉ</span>'
          : '<span class="pill pill-err">REJETÉ</span>';
      return `
        <tr>
          <td class="mono" style="font-size:12px;white-space:nowrap;">${escapeHtml(c.date_enregistrement)}</td>
          <td>
            <div style="font-weight:600;">${escapeHtml(c.code_banque)} — ${escapeHtml(c.nom_banque)}</div>
            <div style="font-size:12px;color:var(--ink-muted);">${escapeHtml(c.code_agence)} · ${escapeHtml(c.nom_agence)}</div>
          </td>
          <td class="mono" style="white-space:nowrap;">
            <div style="font-weight:600;">${fmtDT(c.montant_saisi)}</div>
            <div style="font-size:11.5px;color:var(--ink-muted);">max ${fmtDT(c.montant_max)}</div>
          </td>
          <td class="mono" style="white-space:nowrap;">
            <div>${escapeHtml(c.date_echeance)}</div>
            <div style="font-size:11px;color:${c.jours_restants < c.marge_securite_jours ? 'var(--err)' : 'var(--ink-muted)'};">J${c.jours_restants >= 0 ? '+' : ''}${c.jours_restants}</div>
          </td>
          <td><span class="pill pill-bank">${escapeHtml(c.banque_depot)}</span></td>
          <td>${statusPill}</td>
          <td style="white-space:nowrap;">
            <button type="button" class="btn btn-secondary btn-sm btn-view-json" data-id="${c.id}">JSON</button>
            <button type="button" class="btn btn-danger btn-sm btn-delete-cheque" data-id="${c.id}">Suppr.</button>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.btn-view-json').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = state.cheques.find((x) => x.id === Number(btn.dataset.id));
      if (!ch) return;
      const dict = ch.resultat_dict || JSON.parse(ch.resultat_json);
      openModal({
        title: `Dictionnaire JSON — Chèque #${ch.id} (${ch.statut})`,
        variant: ch.statut === 'REJETÉ' ? 'danger' : 'success',
        jsonObject: dict,
        bodyHtml: `
          ${ch.motif_rejet ? `<p style="color:var(--err);font-weight:600;margin-top:0;">${escapeHtml(ch.motif_rejet)}</p>` : ''}
          <pre class="json-pre" style="border-radius:8px;max-height:320px;">${escapeHtml(JSON.stringify(dict, null, 2))}</pre>
        `
      });
    });
  });

  tbody.querySelectorAll('.btn-delete-cheque').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/cheques/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Chèque supprimé de la base SQLite.', 'success');
        await loadAllData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

// --- Rendu Alertes ---
function renderAlerts() {
  const badge = document.getElementById('alert-badge');
  if (state.alertes.length > 0) {
    badge.hidden = false;
    badge.textContent = state.alertes.length;
  } else {
    badge.hidden = true;
  }

  const list = document.getElementById('alerts-list');
  if (state.alertes.length === 0) {
    list.innerHTML = '<div class="panel empty-state">Aucune alerte de rejet enregistrée.</div>';
    return;
  }

  const typeLabels = {
    MONTANT_DEPASSE: 'Montant supérieur au maximum',
    DATE_INVALIDE: 'Marge de date non respectée',
    DOUBLE_ANOMALIE: 'Montant + date non conformes'
  };

  list.innerHTML = state.alertes
    .map(
      (al) => `
      <div class="alert-card">
        <div class="alert-card-head">
          <div class="alert-card-title">
            <span class="pill pill-err">${escapeHtml(al.niveau)}</span>
            ${escapeHtml(typeLabels[al.type_alerte] || al.type_alerte)}
          </div>
          <div class="alert-card-meta mono">${escapeHtml(al.created_at)}</div>
        </div>
        <p class="alert-card-msg">${escapeHtml(al.message)}</p>
        <div class="alert-card-footer">
          <span><strong>Banque :</strong> ${escapeHtml(al.code_banque || '—')} (${escapeHtml(al.nom_banque || '')})</span>
          <span><strong>Dépôt :</strong> ${escapeHtml(al.banque_depot || '—')}</span>
          <span><strong>Canal :</strong> ${escapeHtml(al.canal)}</span>
          <span><strong>Statut :</strong> ${escapeHtml(al.statut_envoi)}</span>
        </div>
      </div>
    `
    )
    .join('');
}

// --- Rendu Tables Banques & Agences ---
function renderDatabaseTables() {
  document.getElementById('banques-tbody').innerHTML = state.banques
    .map(
      (b) => `
      <tr>
        <td class="mono" style="font-weight:700;">${escapeHtml(b.code_banque)}</td>
        <td><span class="pill pill-bank">${escapeHtml(b.sigle)}</span></td>
        <td>${escapeHtml(b.nom_banque)}</td>
        <td class="mono">${b.nb_agences ?? state.agences.filter((a) => a.code_banque === b.code_banque).length}</td>
      </tr>
    `
    )
    .join('');

  document.getElementById('agences-tbody').innerHTML = state.agences
    .map(
      (a) => `
      <tr>
        <td class="mono"><span class="pill pill-key">${escapeHtml(a.code_banque)} · ${escapeHtml(a.sigle || '')}</span></td>
        <td class="mono" style="font-weight:600;">${escapeHtml(a.code_agence)}</td>
        <td>${escapeHtml(a.nom_agence)}</td>
        <td style="color:var(--ink-secondary);">${escapeHtml(a.ville)}</td>
      </tr>
    `
    )
    .join('');
}

// --- Initialisation des écouteurs d'événements ---
function bindEvents() {
  // Navigation
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Modale
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-ok-btn').addEventListener('click', closeModal);
  document.getElementById('result-modal').addEventListener('click', (e) => {
    if (e.target.id === 'result-modal') closeModal();
  });
  document.getElementById('modal-copy-btn').addEventListener('click', async () => {
    if (!state.lastModalJson) return;
    await navigator.clipboard.writeText(JSON.stringify(state.lastModalJson, null, 2));
    showToast('Dictionnaire JSON copié dans le presse-papiers.', 'success');
  });

  // Dropzone & fichier image
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.[0]) handleImageFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', (e) => {
    if (e.target.files?.[0]) handleImageFile(e.target.files[0]);
  });

  // Spécimens
  document.querySelectorAll('.sample-chip').forEach((btn) => {
    btn.addEventListener('click', () => loadSampleCheque(btn.dataset.sample));
  });

  // Caméra QR Code en direct & import photo
  document.getElementById('btn-start-qr').addEventListener('click', startLiveQR);
  document.getElementById('btn-stop-qr').addEventListener('click', () => {
    stopLiveQR();
    document.getElementById('preview-empty').hidden = false;
  });
  document.getElementById('btn-upload-image').addEventListener('click', () => fileInput.click());

  // Ré-analyser le texte brut (QR Code ou OCR)
  document.getElementById('btn-reparse-ocr').addEventListener('click', () => {
    const raw = document.getElementById('ocr-raw-text').value;
    if (!raw.trim()) {
      showToast('Le champ de texte QR / OCR est vide.', 'error');
      return;
    }
    const qrParsed = parseQRPayload(raw);
    if (qrParsed.code_banque || qrParsed.montant_max !== null || qrParsed.date_echeance) {
      applyQRPayload(raw, 'TEXTE_QR');
      return;
    }
    const parsed = parseChequeText(raw);
    applyParsedOcrFields(parsed);
    document.getElementById('ocr-confidence').textContent = `Analyse ${parsed.confiance}%`;
    showToast('Champs extraits depuis le texte OCR.', 'success');
  });

  // Formulaire chèque
  document.getElementById('input-banque').addEventListener('change', (e) => {
    populateAgencySelect(e.target.value);
    autoAssignDepositBank(e.target.value);
    updateLiveEvaluation();
  });
  ['input-agence', 'input-montant-max', 'input-montant-saisi', 'input-date-echeance', 'input-marge'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateLiveEvaluation);
    document.getElementById(id).addEventListener('change', updateLiveEvaluation);
  });

  document.getElementById('depot-ubci').addEventListener('click', () => setDepositBank('UBCI'));
  document.getElementById('depot-uib').addEventListener('click', () => setDepositBank('UIB'));
  document.getElementById('cheque-form').addEventListener('submit', submitCheque);

  // Copier / télécharger JSON courant
  document.getElementById('btn-copy-json').addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify(buildJsonDictionary(), null, 2));
    showToast('JSON copié dans le presse-papiers.', 'success');
  });
  document.getElementById('btn-download-json').addEventListener('click', () => {
    const json = JSON.stringify(buildJsonDictionary(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cheque-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // Réinitialiser
  document.getElementById('btn-reset-form').addEventListener('click', () => {
    document.getElementById('input-montant-max').value = '';
    document.getElementById('input-montant-saisi').value = '';
    document.getElementById('input-date-echeance').value = addDaysISO(10);
    document.getElementById('ocr-raw-text').value = '';
    document.getElementById('ocr-confidence').textContent = 'En attente';
    document.getElementById('preview-empty').hidden = false;
    document.getElementById('preview-img').hidden = true;
    document.getElementById('preview-canvas').hidden = true;
    state.sourceOCR = 'SAISIE_MANUELLE';
    updateLiveEvaluation();
  });

  // Notifications navigateur
  document.getElementById('btn-enable-notif').addEventListener('click', async () => {
    if (!('Notification' in window)) {
      showToast('Les notifications système ne sont pas supportées par ce navigateur.', 'error');
      return;
    }
    const perm = await Notification.requestPermission();
    showToast(
      perm === 'granted' ? 'Notifications d\'alerte activées.' : 'Notifications refusées par le navigateur.',
      perm === 'granted' ? 'success' : 'error'
    );
  });

  // Filtres historique
  document.getElementById('filter-statut').addEventListener('change', renderHistory);
  document.getElementById('filter-depot').addEventListener('change', renderHistory);

  // Ajout banque
  document.getElementById('form-add-banque').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/banques', {
        method: 'POST',
        body: JSON.stringify({
          code_banque: document.getElementById('new-banque-code').value.trim(),
          sigle: document.getElementById('new-banque-sigle').value.trim(),
          nom_banque: document.getElementById('new-banque-nom').value.trim()
        })
      });
      e.target.reset();
      showToast('Banque ajoutée avec succès.', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Ajout agence
  document.getElementById('form-add-agence').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/agences', {
        method: 'POST',
        body: JSON.stringify({
          code_banque: document.getElementById('new-agence-banque').value,
          code_agence: document.getElementById('new-agence-code').value.trim(),
          nom_agence: document.getElementById('new-agence-nom').value.trim(),
          ville: document.getElementById('new-agence-ville').value.trim()
        })
      });
      e.target.reset();
      showToast('Agence ajoutée avec intégrité FK vérifiée.', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Export complet du lot JSON (fonctionne aussi sur GitHub Pages)
  document.getElementById('btn-export-all').addEventListener('click', () => {
    const list = state.cheques.map((c) => c.resultat_dict || JSON.parse(c.resultat_json));
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cheques-export-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast(`${list.length} chèque(s) exporté(s) en JSON.`, 'success');
  });

  // Installation PWA
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    document.getElementById('btn-install-pwa').hidden = false;
  });
  document.getElementById('btn-install-pwa').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    document.getElementById('btn-install-pwa').hidden = true;
  });
}

// --- Enregistrement du Service Worker ---
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service Worker non enregistré :', err);
    });
  }
}

// --- Démarrage ---
document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('input-date-echeance').value = addDaysISO(10);
  bindEvents();
  registerServiceWorker();
  await loadAllData();
});
