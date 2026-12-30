-- Données initiales : Banques et Agences tunisiennes (codes officiels BCT)
PRAGMA foreign_keys = ON;

INSERT OR IGNORE INTO banques (code_banque, nom_banque, sigle, est_banque_depot, actif) VALUES
('08', 'Banque Internationale Arabe de Tunisie', 'BIAT', 0, 1),
('11', 'Union Bancaire pour le Commerce et l''Industrie', 'UBCI', 1, 1),
('12', 'Union Internationale de Banques', 'UIB', 1, 1),
('04', 'Attijari Bank Tunisie', 'ATTIJARI', 0, 1),
('03', 'Banque Nationale Agricole', 'BNA', 0, 1),
('10', 'Société Tunisienne de Banque', 'STB', 0, 1),
('07', 'Amen Bank', 'AMEN', 0, 1),
('05', 'Banque de Tunisie', 'BT', 0, 1),
('14', 'Banque de l''Habitat', 'BH', 0, 1),
('25', 'Banque Zitouna', 'ZITOUNA', 0, 1);

INSERT OR IGNORE INTO agences (code_agence, code_banque, nom_agence, ville, adresse) VALUES
-- BIAT (08)
('045', '08', 'Agence Tunis Centre - Av. Habib Bourguiba', 'Tunis', '70-72 Avenue Habib Bourguiba, 1000 Tunis'),
('012', '08', 'Agence Les Berges du Lac 1', 'Tunis', 'Rue du Lac Constance, 1053 Tunis'),
('089', '08', 'Agence Sfax Hedi Chaker', 'Sfax', 'Avenue Hédi Chaker, 3000 Sfax'),
('114', '08', 'Agence Sousse Khezama', 'Sousse', 'Boulevard du 14 Janvier, 4051 Sousse'),

-- UBCI (11) - Banque de dépôt
('001', '11', 'Agence Siège - Avenue de la Liberté', 'Tunis', '139 Avenue de la Liberté, 1002 Tunis'),
('018', '11', 'Agence El Menzah 6', 'Ariana', 'Avenue Othman Ibn Affane, 2091 Ariana'),
('034', '11', 'Agence Sfax Médina', 'Sfax', 'Avenue Habib Maâzoun, 3000 Sfax'),

-- UIB (12) - Banque de dépôt
('002', '12', 'Agence Centrale Habib Bourguiba', 'Tunis', '65 Avenue Habib Bourguiba, 1000 Tunis'),
('027', '12', 'Agence La Marsa Plage', 'Tunis', 'Avenue Habib Bourguiba, 2070 La Marsa'),
('051', '12', 'Agence Sousse Centre', 'Sousse', 'Avenue Habib Bourguiba, 4000 Sousse'),

-- Attijari Bank (04)
('009', '04', 'Agence Centre Urbain Nord', 'Tunis', 'Boulevard de la Terre, 1082 Tunis'),
('063', '04', 'Agence Nabeul Centre', 'Nabeul', 'Avenue Habib Thameur, 8000 Nabeul'),

-- BNA (03)
('015', '03', 'Agence Tunis Mohamed V', 'Tunis', 'Rue Hédi Nouira, 1001 Tunis'),
('072', '03', 'Agence Bizerte Corniche', 'Bizerte', 'Avenue Taïeb Mhiri, 7000 Bizerte'),

-- STB (10)
('004', '10', 'Agence Siège Hédi Nouira', 'Tunis', 'Rue Hédi Nouira, 1001 Tunis'),
('041', '10', 'Agence Monastir Centre', 'Monastir', 'Avenue de l''Indépendance, 5000 Monastir'),

-- Amen Bank (07)
('021', '07', 'Agence Mohamed V', 'Tunis', 'Avenue Mohamed V, 1002 Tunis'),
('088', '07', 'Agence Sfax Route de Tunis', 'Sfax', 'Route de Tunis Km 2, 3002 Sfax'),

-- Banque de Tunisie (05)
('007', '05', 'Agence Avenue de France', 'Tunis', '2 Rue de Turquie, 1001 Tunis'),

-- BH Bank (14)
('019', '14', 'Agence Ariana Centre', 'Ariana', 'Avenue Habib Bourguiba, 2080 Ariana'),

-- Banque Zitouna (25)
('011', '25', 'Agence Kram Ouest', 'Tunis', '2 Boulevard Qualité de la Vie, 2015 Le Kram');
