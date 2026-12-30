-- Schéma relationnel SQLite - Gestion de Chèques Scannés (Tunisie)
-- Activez toujours PRAGMA foreign_keys = ON à chaque connexion.

PRAGMA foreign_keys = ON;

-- 1. Table des banques (clé primaire : code_banque à 2 chiffres)
CREATE TABLE IF NOT EXISTS banques (
    code_banque TEXT PRIMARY KEY,
    nom_banque TEXT NOT NULL,
    sigle TEXT NOT NULL,
    est_banque_depot INTEGER NOT NULL DEFAULT 0 CHECK (est_banque_depot IN (0, 1)),
    actif INTEGER NOT NULL DEFAULT 1 CHECK (actif IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Table des agences (clé primaire : id_agence, clé étrangère : code_banque -> banques.code_banque)
CREATE TABLE IF NOT EXISTS agences (
    id_agence INTEGER PRIMARY KEY AUTOINCREMENT,
    code_agence TEXT NOT NULL,
    code_banque TEXT NOT NULL,
    nom_agence TEXT NOT NULL,
    ville TEXT NOT NULL,
    adresse TEXT,
    UNIQUE (code_banque, code_agence),
    FOREIGN KEY (code_banque) REFERENCES banques(code_banque)
        ON UPDATE CASCADE
        ON DELETE RESTRICT
);

-- 3. Table des chèques traités et stockés au format dictionnaire JSON
CREATE TABLE IF NOT EXISTS cheques (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code_banque TEXT NOT NULL,
    code_agence TEXT NOT NULL,
    nom_banque TEXT NOT NULL,
    nom_agence TEXT NOT NULL,
    montant_max REAL NOT NULL CHECK (montant_max >= 0),
    montant_saisi REAL NOT NULL CHECK (montant_saisi >= 0),
    date_echeance TEXT NOT NULL,
    banque_depot TEXT NOT NULL CHECK (banque_depot IN ('UBCI', 'UIB')),
    marge_securite_jours INTEGER NOT NULL DEFAULT 3 CHECK (marge_securite_jours BETWEEN 2 AND 3),
    jours_restants INTEGER NOT NULL,
    statut TEXT NOT NULL CHECK (statut IN ('APPROUVÉ', 'REJETÉ')),
    motif_rejet TEXT,
    source_ocr TEXT DEFAULT 'SCAN_OCR',
    texte_ocr_brut TEXT,
    resultat_json TEXT NOT NULL,
    date_enregistrement TEXT NOT NULL,
    FOREIGN KEY (code_banque) REFERENCES banques(code_banque)
        ON UPDATE CASCADE
        ON DELETE RESTRICT,
    FOREIGN KEY (code_banque, code_agence) REFERENCES agences(code_banque, code_agence)
        ON UPDATE CASCADE
        ON DELETE RESTRICT
);

-- 4. Table des alertes déclenchées lors des rejets
CREATE TABLE IF NOT EXISTS alertes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cheque_id INTEGER,
    type_alerte TEXT NOT NULL CHECK (type_alerte IN ('MONTANT_DEPASSE', 'DATE_INVALIDE', 'DOUBLE_ANOMALIE')),
    niveau TEXT NOT NULL DEFAULT 'CRITIQUE' CHECK (niveau IN ('AVERTISSEMENT', 'CRITIQUE')),
    message TEXT NOT NULL,
    canal TEXT NOT NULL DEFAULT 'APPLICATION + NOTIFICATION + WEBHOOK',
    statut_envoi TEXT NOT NULL DEFAULT 'ENVOYÉE',
    details_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (cheque_id) REFERENCES cheques(id)
        ON DELETE CASCADE
);

-- Index pour accélérer les recherches et filtres
CREATE INDEX IF NOT EXISTS idx_agences_banque ON agences(code_banque);
CREATE INDEX IF NOT EXISTS idx_cheques_statut ON cheques(statut);
CREATE INDEX IF NOT EXISTS idx_cheques_depot ON cheques(banque_depot);
CREATE INDEX IF NOT EXISTS idx_cheques_date ON cheques(date_enregistrement);
CREATE INDEX IF NOT EXISTS idx_alertes_cheque ON alertes(cheque_id);
