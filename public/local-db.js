/**
 * Couche de base de données relationnelle locale (localStorage)
 * Permet à ChequeGuard PWA de fonctionner à 100 % sur GitHub Pages (sans serveur Node.js),
 * avec les mêmes tables (banques, agences, cheques, alertes), clés primaires/étrangères
 * et règles de validation que le backend SQLite.
 */

const KEYS = {
  banques: 'cg_db_banques_v1',
  agences: 'cg_db_agences_v1',
  cheques: 'cg_db_cheques_v1',
  alertes: 'cg_db_alertes_v1',
  seqCheque: 'cg_db_seq_cheque_v1',
  seqAlerte: 'cg_db_seq_alerte_v1',
  seqAgence: 'cg_db_seq_agence_v1'
};

const SEED_BANQUES = [
  { code_banque: '08', nom_banque: 'Banque Internationale Arabe de Tunisie', sigle: 'BIAT', est_banque_depot: 0, actif: 1 },
  { code_banque: '11', nom_banque: "Union Bancaire pour le Commerce et l'Industrie", sigle: 'UBCI', est_banque_depot: 1, actif: 1 },
  { code_banque: '12', nom_banque: 'Union Internationale de Banques', sigle: 'UIB', est_banque_depot: 1, actif: 1 },
  { code_banque: '04', nom_banque: 'Attijari Bank Tunisie', sigle: 'ATTIJARI', est_banque_depot: 0, actif: 1 },
  { code_banque: '03', nom_banque: 'Banque Nationale Agricole', sigle: 'BNA', est_banque_depot: 0, actif: 1 },
  { code_banque: '10', nom_banque: 'Société Tunisienne de Banque', sigle: 'STB', est_banque_depot: 0, actif: 1 },
  { code_banque: '07', nom_banque: 'Amen Bank', sigle: 'AMEN', est_banque_depot: 0, actif: 1 },
  { code_banque: '05', nom_banque: 'Banque de Tunisie', sigle: 'BT', est_banque_depot: 0, actif: 1 },
  { code_banque: '14', nom_banque: "Banque de l'Habitat", sigle: 'BH', est_banque_depot: 0, actif: 1 },
  { code_banque: '25', nom_banque: 'Banque Zitouna', sigle: 'ZITOUNA', est_banque_depot: 0, actif: 1 }
];

const SEED_AGENCES = [
  { id_agence: 1, code_agence: '045', code_banque: '08', nom_agence: 'Agence Tunis Centre - Av. Habib Bourguiba', ville: 'Tunis' },
  { id_agence: 2, code_agence: '012', code_banque: '08', nom_agence: 'Agence Les Berges du Lac 1', ville: 'Tunis' },
  { id_agence: 3, code_agence: '089', code_banque: '08', nom_agence: 'Agence Sfax Hedi Chaker', ville: 'Sfax' },
  { id_agence: 4, code_agence: '114', code_banque: '08', nom_agence: 'Agence Sousse Khezama', ville: 'Sousse' },
  { id_agence: 5, code_agence: '001', code_banque: '11', nom_agence: 'Agence Siège - Avenue de la Liberté', ville: 'Tunis' },
  { id_agence: 6, code_agence: '018', code_banque: '11', nom_agence: 'Agence El Menzah 6', ville: 'Ariana' },
  { id_agence: 7, code_agence: '034', code_banque: '11', nom_agence: 'Agence Sfax Médina', ville: 'Sfax' },
  { id_agence: 8, code_agence: '002', code_banque: '12', nom_agence: 'Agence Centrale Habib Bourguiba', ville: 'Tunis' },
  { id_agence: 9, code_agence: '027', code_banque: '12', nom_agence: 'Agence La Marsa Plage', ville: 'Tunis' },
  { id_agence: 10, code_agence: '051', code_banque: '12', nom_agence: 'Agence Sousse Centre', ville: 'Sousse' },
  { id_agence: 11, code_agence: '009', code_banque: '04', nom_agence: 'Agence Centre Urbain Nord', ville: 'Tunis' },
  { id_agence: 12, code_agence: '063', code_banque: '04', nom_agence: 'Agence Nabeul Centre', ville: 'Nabeul' },
  { id_agence: 13, code_agence: '015', code_banque: '03', nom_agence: 'Agence Tunis Mohamed V', ville: 'Tunis' },
  { id_agence: 14, code_agence: '072', code_banque: '03', nom_agence: 'Agence Bizerte Corniche', ville: 'Bizerte' },
  { id_agence: 15, code_agence: '004', code_banque: '10', nom_agence: 'Agence Siège Hédi Nouira', ville: 'Tunis' },
  { id_agence: 16, code_agence: '041', code_banque: '10', nom_agence: 'Agence Monastir Centre', ville: 'Monastir' },
  { id_agence: 17, code_agence: '021', code_banque: '07', nom_agence: 'Agence Mohamed V', ville: 'Tunis' },
  { id_agence: 18, code_agence: '088', code_banque: '07', nom_agence: 'Agence Sfax Route de Tunis', ville: 'Sfax' },
  { id_agence: 19, code_agence: '007', code_banque: '05', nom_agence: 'Agence Avenue de France', ville: 'Tunis' },
  { id_agence: 20, code_agence: '019', code_banque: '14', nom_agence: 'Agence Ariana Centre', ville: 'Ariana' },
  { id_agence: 21, code_agence: '011', code_banque: '25', nom_agence: 'Agence Kram Ouest', ville: 'Tunis' }
];

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function nextId(seqKey) {
  const n = Number(localStorage.getItem(seqKey) || '0') + 1;
  localStorage.setItem(seqKey, String(n));
  return n;
}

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

function roundTND(val) {
  return Math.round((Number(val) + Number.EPSILON) * 1000) / 1000;
}

function computeDaysRemaining(dateISO) {
  const today = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${dateISO}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function ensureInitialized() {
  if (!localStorage.getItem(KEYS.banques)) {
    writeJSON(KEYS.banques, SEED_BANQUES);
  }
  if (!localStorage.getItem(KEYS.agences)) {
    writeJSON(KEYS.agences, SEED_AGENCES);
    localStorage.setItem(KEYS.seqAgence, String(SEED_AGENCES.length));
  }
  if (!localStorage.getItem(KEYS.cheques)) {
    writeJSON(KEYS.cheques, []);
    writeJSON(KEYS.alertes, []);
    // Insérer 2 chèques de démonstration au premier lancement
    localCreateCheque({
      code_banque: '08',
      code_agence: '045',
      montant_max: 5000.0,
      montant_saisi: 3250.5,
      date_echeance: addDaysISO(12),
      banque_depot: 'UBCI',
      marge_securite_jours: 3,
      source_ocr: 'DÉMONSTRATION'
    });
    localCreateCheque({
      code_banque: '04',
      code_agence: '009',
      montant_max: 2000.0,
      montant_saisi: 2450.0,
      date_echeance: addDaysISO(1),
      banque_depot: 'UIB',
      marge_securite_jours: 3,
      source_ocr: 'DÉMONSTRATION'
    });
  }
}

export function localGetBanques() {
  ensureInitialized();
  const banques = readJSON(KEYS.banques, []);
  const agences = readJSON(KEYS.agences, []);
  return banques
    .map((b) => ({
      ...b,
      nb_agences: agences.filter((a) => a.code_banque === b.code_banque).length
    }))
    .sort((a, b) => a.code_banque.localeCompare(b.code_banque));
}

export function localAddBanque({ code_banque, sigle, nom_banque, est_banque_depot = 0 }) {
  ensureInitialized();
  const code = String(code_banque || '').trim().padStart(2, '0');
  const nom = String(nom_banque || '').trim();
  const sig = String(sigle || nom.slice(0, 8)).trim().toUpperCase();
  if (!/^\d{2}$/.test(code) || !nom) {
    throw new Error('Le code banque (2 chiffres) et le nom sont obligatoires.');
  }
  const banques = readJSON(KEYS.banques, []);
  if (banques.some((b) => b.code_banque === code)) {
    throw new Error(`Violation clé primaire : la banque '${code}' existe déjà.`);
  }
  const created = { code_banque: code, nom_banque: nom, sigle: sig, est_banque_depot: est_banque_depot ? 1 : 0, actif: 1 };
  banques.push(created);
  writeJSON(KEYS.banques, banques);
  return created;
}

export function localGetAgences() {
  ensureInitialized();
  const banques = readJSON(KEYS.banques, []);
  const agences = readJSON(KEYS.agences, []);
  return agences
    .map((a) => {
      const b = banques.find((x) => x.code_banque === a.code_banque);
      return { ...a, nom_banque: b?.nom_banque || '', sigle: b?.sigle || '' };
    })
    .sort((a, b) => a.code_banque.localeCompare(b.code_banque) || a.code_agence.localeCompare(b.code_agence));
}

export function localAddAgence({ code_banque, code_agence, nom_agence, ville }) {
  ensureInitialized();
  const cb = String(code_banque || '').trim().padStart(2, '0');
  const ca = String(code_agence || '').trim().padStart(3, '0');
  const nom = String(nom_agence || '').trim();
  const v = String(ville || 'Tunis').trim();
  if (!/^\d{2}$/.test(cb) || !/^\d{3}$/.test(ca) || !nom) {
    throw new Error('code_banque (2 chiffres), code_agence (3 chiffres) et nom_agence sont obligatoires.');
  }
  const banques = readJSON(KEYS.banques, []);
  const bank = banques.find((b) => b.code_banque === cb);
  if (!bank) {
    throw new Error(`Violation clé étrangère : banque '${cb}' introuvable.`);
  }
  const agences = readJSON(KEYS.agences, []);
  if (agences.some((a) => a.code_banque === cb && a.code_agence === ca)) {
    throw new Error(`L'agence '${ca}' existe déjà pour la banque '${cb}'.`);
  }
  const created = { id_agence: nextId(KEYS.seqAgence), code_agence: ca, code_banque: cb, nom_agence: nom, ville: v };
  agences.push(created);
  writeJSON(KEYS.agences, agences);
  return { ...created, nom_banque: bank.nom_banque, sigle: bank.sigle };
}

export function localGetCheques() {
  ensureInitialized();
  return readJSON(KEYS.cheques, []).sort((a, b) => b.id - a.id);
}

export function localGetAlertes() {
  ensureInitialized();
  const cheques = readJSON(KEYS.cheques, []);
  return readJSON(KEYS.alertes, [])
    .map((al) => {
      const c = cheques.find((x) => x.id === al.cheque_id);
      return {
        ...al,
        code_banque: c?.code_banque,
        code_agence: c?.code_agence,
        nom_banque: c?.nom_banque,
        banque_depot: c?.banque_depot,
        montant_max: c?.montant_max,
        montant_saisi: c?.montant_saisi,
        date_echeance: c?.date_echeance
      };
    })
    .sort((a, b) => b.id - a.id);
}

export function localCreateCheque(body) {
  ensureInitialized();
  const cb = String(body.code_banque || '').trim().padStart(2, '0');
  const ca = String(body.code_agence || '').trim().padStart(3, '0');
  const banques = readJSON(KEYS.banques, []);
  const agences = readJSON(KEYS.agences, []);
  const bank = banques.find((b) => b.code_banque === cb);
  if (!bank) throw new Error(`Banque introuvable pour le code '${cb}' (violation FK).`);
  const agency = agences.find((a) => a.code_banque === cb && a.code_agence === ca);
  if (!agency) throw new Error(`Agence '${ca}' introuvable pour la banque '${cb}' (violation FK).`);

  let depot = body.banque_depot;
  if (!depot || depot === 'AUTO') {
    depot = bank.sigle === 'UIB' ? 'UIB' : 'UBCI';
  }
  if (!['UBCI', 'UIB'].includes(depot)) {
    throw new Error('La banque de dépôt doit être UBCI ou UIB.');
  }

  const marge = Number(body.marge_securite_jours) === 2 ? 2 : 3;
  const maxVal = roundTND(body.montant_max);
  const saisiVal = roundTND(body.montant_saisi);
  const joursRestants = computeDaysRemaining(body.date_echeance);
  if (Number.isNaN(maxVal) || maxVal < 0) throw new Error('Le montant maximum est invalide.');
  if (Number.isNaN(saisiVal) || saisiVal <= 0) throw new Error('Le montant saisi doit être strictement positif.');
  if (joursRestants === null) throw new Error("Date d'échéance invalide.");

  const anomalies = [];
  let montantDepasse = false;
  let dateInvalide = false;

  if (saisiVal > maxVal) {
    montantDepasse = true;
    anomalies.push(
      `Montant saisi (${saisiVal.toFixed(3)} DT) supérieur au montant maximum autorisé (${maxVal.toFixed(3)} DT) — dépassement de ${roundTND(saisiVal - maxVal).toFixed(3)} DT.`
    );
  }
  if (joursRestants < 0) {
    dateInvalide = true;
    anomalies.push(`Date d'échéance dépassée depuis ${Math.abs(joursRestants)} jour(s) (échéance : ${body.date_echeance}).`);
  } else if (joursRestants < marge) {
    dateInvalide = true;
    anomalies.push(
      `Marge de sécurité insuffisante : ${joursRestants} jour(s) restant(s) avant l'échéance (${body.date_echeance}), minimum requis : ${marge} jours.`
    );
  }

  const statut = anomalies.length > 0 ? 'REJETÉ' : 'APPROUVÉ';
  const motifRejet = anomalies.length > 0 ? anomalies.join(' | ') : null;
  let typeAlerte = null;
  if (montantDepasse && dateInvalide) typeAlerte = 'DOUBLE_ANOMALIE';
  else if (montantDepasse) typeAlerte = 'MONTANT_DEPASSE';
  else if (dateInvalide) typeAlerte = 'DATE_INVALIDE';

  const timestamp = nowTimestamp();
  const dict = {
    banque: cb,
    'nom de la banque': bank.nom_banque,
    agence: ca,
    "nom de l'agence": agency.nom_agence,
    montant: maxVal,
    'montant saisi': saisiVal,
    "date d'échéance": body.date_echeance,
    'banque de dépôt': depot,
    date: timestamp
  };

  const chequeId = nextId(KEYS.seqCheque);
  const cheque = {
    id: chequeId,
    code_banque: cb,
    code_agence: ca,
    nom_banque: bank.nom_banque,
    nom_agence: agency.nom_agence,
    montant_max: maxVal,
    montant_saisi: saisiVal,
    date_echeance: body.date_echeance,
    banque_depot: depot,
    marge_securite_jours: marge,
    jours_restants: joursRestants,
    statut,
    motif_rejet: motifRejet,
    source_ocr: String(body.source_ocr || 'SCAN_QR_OCR'),
    texte_ocr_brut: String(body.texte_ocr_brut || ''),
    resultat_json: JSON.stringify(dict, null, 2),
    resultat_dict: dict,
    date_enregistrement: timestamp
  };

  const cheques = readJSON(KEYS.cheques, []);
  cheques.push(cheque);
  writeJSON(KEYS.cheques, cheques);

  let alerte = null;
  if (statut === 'REJETÉ') {
    const alertes = readJSON(KEYS.alertes, []);
    alerte = {
      id: nextId(KEYS.seqAlerte),
      cheque_id: chequeId,
      type_alerte: typeAlerte,
      niveau: 'CRITIQUE',
      message: motifRejet,
      canal: 'APPLICATION + NOTIFICATION + STOCKAGE LOCAL',
      statut_envoi: 'ENVOYÉE',
      details_json: JSON.stringify(dict),
      created_at: timestamp
    };
    alertes.push(alerte);
    writeJSON(KEYS.alertes, alertes);
  }

  return { cheque, anomalies, alerte };
}

export function localDeleteCheque(id) {
  ensureInitialized();
  const numId = Number(id);
  writeJSON(
    KEYS.cheques,
    readJSON(KEYS.cheques, []).filter((c) => c.id !== numId)
  );
  writeJSON(
    KEYS.alertes,
    readJSON(KEYS.alertes, []).filter((a) => a.cheque_id !== numId)
  );
  return { deleted: true, id: numId };
}
