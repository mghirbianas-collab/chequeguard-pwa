/**
 * Module QR Code — ChequeGuard PWA
 * Fonctionne sur smartphone (Android & iOS Safari) et PC :
 *  - Utilise l'API native BarcodeDetector si disponible (ultra-rapide sur Chrome Android)
 *  - Bascule automatiquement sur jsQR (CDN) pour iOS Safari / Firefox / Desktop
 *  - Analyse les formats QR bancaires (JSON, clé=valeur, séparateur |, URL, RIB 20 chiffres)
 */

const JSQR_CDN = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
let jsQrPromise = null;

function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (jsQrPromise) return jsQrPromise;
  jsQrPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = JSQR_CDN;
    script.async = true;
    script.onload = () => resolve(window.jsQR);
    script.onerror = () => reject(new Error('Bibliothèque jsQR inaccessible (hors-ligne ou bloquée).'));
    document.head.appendChild(script);
  });
  return jsQrPromise;
}

function normalizeDate(str) {
  if (!str) return '';
  const s = String(str).trim();
  let m = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})[-/.](\d{2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return '';
}

function toAmount(val) {
  if (val === undefined || val === null || val === '') return null;
  const cleaned = String(val).replace(/\s+/g, '').replace(',', '.').replace(/[^\d.]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num * 1000) / 1000 : null;
}

/**
 * Analyse le contenu brut lu depuis un QR code de chèque.
 * Supporte JSON, URL query string, paires clé=valeur, format pipe (|), ou RIB tunisien (20 chiffres).
 */
export function parseQRPayload(rawText) {
  const raw = String(rawText || '').trim();
  const out = {
    raw,
    code_banque: '',
    code_agence: '',
    montant_max: null,
    montant_saisi: null,
    date_echeance: '',
    banque_depot: ''
  };

  if (!raw) return out;

  // 1. Format JSON
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw);
      const bank = obj.banque ?? obj.code_banque ?? obj.bank ?? '';
      const agency = obj.agence ?? obj.code_agence ?? obj.agency ?? '';
      if (bank) out.code_banque = String(bank).replace(/\D/g, '').padStart(2, '0').slice(0, 2);
      if (agency) out.code_agence = String(agency).replace(/\D/g, '').padStart(3, '0').slice(0, 3);
      out.montant_max = toAmount(obj.montant_max ?? obj.montant ?? obj.plafond ?? obj.max);
      out.montant_saisi = toAmount(obj['montant saisi'] ?? obj.montant_saisi ?? obj.saisi);
      out.date_echeance = normalizeDate(obj["date d'échéance"] ?? obj.date_echeance ?? obj.echeance ?? obj.validite);
      const depot = String(obj['banque de dépôt'] ?? obj.banque_depot ?? obj.depot ?? '').toUpperCase();
      if (depot === 'UBCI' || depot === 'UIB') out.banque_depot = depot;

      // Si un RIB est présent dans le JSON
      if (!out.code_banque && obj.rib) {
        const digits = String(obj.rib).replace(/\D/g, '');
        if (digits.length >= 5) {
          out.code_banque = digits.slice(0, 2);
          out.code_agence = digits.slice(2, 5);
        }
      }
      return out;
    } catch {
      // Fallback aux autres parseurs
    }
  }

  // 2. Format URL (ex: https://tunicheque.tn/v?rib=08045...&max=5000&ech=2027-01-20)
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const rib = u.searchParams.get('rib') || '';
      const digits = rib.replace(/\D/g, '');
      if (digits.length >= 5) {
        out.code_banque = digits.slice(0, 2);
        out.code_agence = digits.slice(2, 5);
      }
      const bq = u.searchParams.get('banque') || u.searchParams.get('code_banque');
      const ag = u.searchParams.get('agence') || u.searchParams.get('code_agence');
      if (bq) out.code_banque = bq.padStart(2, '0').slice(0, 2);
      if (ag) out.code_agence = ag.padStart(3, '0').slice(0, 3);
      out.montant_max = toAmount(u.searchParams.get('montant_max') || u.searchParams.get('max') || u.searchParams.get('montant'));
      out.montant_saisi = toAmount(u.searchParams.get('montant_saisi') || u.searchParams.get('saisi'));
      out.date_echeance = normalizeDate(u.searchParams.get('date_echeance') || u.searchParams.get('ech') || u.searchParams.get('validite'));
      return out;
    } catch {
      // Fallback aux autres parseurs
    }
  }

  // 3. Format séparateur pipe (ex: 08|045|5000.000|2027-01-20 ou 08|045|5000.000|3250.500|2027-01-20)
  if (raw.includes('|') && !raw.includes('=')) {
    const parts = raw.split('|').map((p) => p.trim());
    if (parts.length >= 2 && /^\d{2}$/.test(parts[0]) && /^\d{3}$/.test(parts[1])) {
      out.code_banque = parts[0];
      out.code_agence = parts[1];
      if (parts.length === 4) {
        out.montant_max = toAmount(parts[2]);
        out.date_echeance = normalizeDate(parts[3]);
      } else if (parts.length >= 5) {
        out.montant_max = toAmount(parts[2]);
        out.montant_saisi = toAmount(parts[3]);
        out.date_echeance = normalizeDate(parts[4]);
      }
      return out;
    }
  }

  // 4. Format clé=valeur (ex: RIB=08045001234567890123;PLAFOND=5000;ECHEANCE=2027-01-20)
  const kvMatch = raw.match(/(?:RIB|BANQUE|BQ|AGENCE|AG|PLAFOND|MAX|MONTANT|ECHEANCE|VALIDITE)\s*[:=]/i);
  if (kvMatch) {
    const upper = raw.toUpperCase();
    const ribM = upper.match(/RIB\s*[:=]\s*([\d\s]{5,25})/);
    if (ribM) {
      const d = ribM[1].replace(/\D/g, '');
      out.code_banque = d.slice(0, 2);
      out.code_agence = d.slice(2, 5);
    }
    const bqM = upper.match(/(?:BANQUE|BQ)\s*[:=]\s*(\d{2})/);
    const agM = upper.match(/(?:AGENCE|AG)\s*[:=]\s*(\d{3})/);
    if (bqM) out.code_banque = bqM[1];
    if (agM) out.code_agence = agM[1];

    const maxM = upper.match(/(?:PLAFOND|MONTANT[\s_]*MAX|MAX)\s*[:=]\s*([\d.,]+)/);
    if (maxM) out.montant_max = toAmount(maxM[1]);

    const saisiM = upper.match(/(?:MONTANT[\s_]*SAISI|MONTANT|MNT)\s*[:=]\s*([\d.,]+)/);
    if (saisiM) out.montant_saisi = toAmount(saisiM[1]);

    const dtM = upper.match(/(?:ECHEANCE|ÉCHÉANCE|VALIDITE|VALIDITÉ|ECH)\s*[:=]\s*(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/.]\d{2}[-/.]\d{4})/);
    if (dtM) out.date_echeance = normalizeDate(dtM[1]);

    const depM = upper.match(/DEPOT\s*[:=]\s*(UBCI|UIB)/);
    if (depM) out.banque_depot = depM[1];
    return out;
  }

  // 5. Fallback : recherche d'un RIB tunisien 20 chiffres nu + date éventuelle
  const rib20 = raw.replace(/[\s-]/g, '').match(/\d{20}/);
  if (rib20) {
    out.code_banque = rib20[0].slice(0, 2);
    out.code_agence = rib20[0].slice(2, 5);
  }
  const anyDate = raw.match(/(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/.]\d{2}[-/.]\d{4})/);
  if (anyDate) {
    out.date_echeance = normalizeDate(anyDate[1]);
  }
  return out;
}

/**
 * Détecte un QR code dans un canvas ou un élément image/vidéo.
 */
export async function detectQRFromSource(source, workCanvas = null) {
  // 1. API native BarcodeDetector (Chrome Android / Edge / Desktop)
  if ('BarcodeDetector' in window) {
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(source);
      if (codes && codes.length > 0 && codes[0].rawValue) {
        return codes[0].rawValue;
      }
      return null;
    } catch {
      // Continue vers fallback jsQR
    }
  }

  // 2. Fallback universel jsQR (iOS Safari, Firefox)
  const jsQR = await loadJsQR();
  const canvas = workCanvas || document.createElement('canvas');
  const w = source.videoWidth || source.naturalWidth || source.width || 0;
  const h = source.videoHeight || source.naturalHeight || source.height || 0;
  if (!w || !h) return null;

  // Limite la résolution pour garder une lecture rapide sur smartphone
  const scale = Math.min(1, 900 / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'dontInvert'
  });
  return decoded ? decoded.data : null;
}

/**
 * Contrôleur de caméra en direct pour scanner un QR code sur smartphone ou webcam PC
 */
export class LiveQRScanner {
  constructor(videoEl, { onResult, onError, onStatus }) {
    this.videoEl = videoEl;
    this.onResult = onResult;
    this.onError = onError;
    this.onStatus = onStatus || (() => {});
    this.stream = null;
    this.rafId = null;
    this.running = false;
    this.workCanvas = document.createElement('canvas');
    this.lastScanAt = 0;
  }

  async start(facingMode = 'environment') {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        'La caméra nécessite une connexion sécurisée (HTTPS ou localhost). Sur smartphone, ouvrez l\'application via HTTPS.'
      );
    }

    this.stop();
    this.onStatus('Ouverture de la caméra…');

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
    } catch (err) {
      throw new Error(
        err.name === 'NotAllowedError'
          ? 'Accès caméra refusé. Autorisez la caméra dans les paramètres du navigateur.'
          : `Impossible d'ouvrir la caméra : ${err.message}`
      );
    }

    this.videoEl.srcObject = this.stream;
    this.videoEl.setAttribute('playsinline', 'true'); // Requis sur iOS Safari
    await this.videoEl.play();

    this.running = true;
    this.onStatus('Placez le QR code du chèque dans le cadre');
    this._loop();
  }

  async _loop() {
    if (!this.running) return;
    const now = performance.now();
    // Analyse toutes les ~220 ms pour économiser la batterie smartphone
    if (now - this.lastScanAt > 220 && this.videoEl.readyState >= 2) {
      this.lastScanAt = now;
      try {
        const value = await detectQRFromSource(this.videoEl, this.workCanvas);
        if (value) {
          this.stop();
          this.onResult(value);
          return;
        }
      } catch (err) {
        if (this.onError) this.onError(err);
      }
    }
    this.rafId = requestAnimationFrame(() => this._loop());
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }
}
