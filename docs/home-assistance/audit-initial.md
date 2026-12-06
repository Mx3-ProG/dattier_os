# Home Assistance dans Studio OS — audit et intégration du 2 décembre 2026

Le module existait déjà. Il ne couvre pas encore toute l’application du ZIP. Cette intervention renforce le socle, le parcours intervenant et le catalogue de templates ; elle ne constitue pas une migration complète de la bêta en production.

## Références examinées

- Archive locale `exemples/home_assistance.zip` : sources, migrations, tests, README et documentation. Les dépendances, fichiers de configuration secrets et historique Git de l’archive n’ont pas été importés.
- Bêta `https://homeassistance-beta.vercel.app/fr` : accueil public, connexion et accès de démonstration intervenant observés.
- Studio OS : domaine `src/features/home-assistance`, composants, routes, migrations 179 à 184, catalogue métier, CMS, droits et tests.
- Les déclarations de livraison dans `docs/STATUS.md` du ZIP servent d’inventaire ; les 53 tests annoncés par son auteur n’ont pas été réexécutés contre sa propre base Supabase.

## Comparaison fonctionnelle

| Fonction du ZIP | Studio OS après cette intervention | Écart concret |
| --- | --- | --- |
| Agence / isolation des organisations | Secteur `home_assistance`, données rattachées à l’établissement, RLS | Configuration et validation de la cliente sur une base cible à effectuer |
| Bénéficiaires | Dossiers liés aux clients : nom, adresse | Préférences détaillées, plusieurs adresses, cycle de modification / archivage et auto-inscription à compléter |
| Proches | Autorisations explicites et révocables par bénéficiaire | Invitation et association des comptes publics à fluidifier |
| Intervenants | Compte d’équipe lié à une fiche intervenant, compétences et zone | Langues, capacité hebdomadaire, contrats et préférences d’affectation non reproduits |
| Disponibilités et absences | Plages datées disponibles / indisponibles gérées par le responsable | Disponibilités hebdomadaires et demande d’absence avec approbation depuis l’espace intervenant manquantes |
| Catalogue de prestations | Tarif horaire, durée minimale, frais de déplacement, compétences, vérification des prestations réglementées | Catégories, prix historisés, édition et désactivation ergonomiques à compléter |
| Créneaux | Recherche côté gestion, disponibilité, absence, compétences et conflits | Fuseau de l’agence configurable, préavis, plafonds hebdomadaires et parcours de créneaux côté client à compléter |
| Affectations | Affectation manuelle et tampon fixe de 30 minutes | Classement explicable par continuité, langue, préférence, charge et distance absent |
| Interventions | Demande, confirmation, démarrage, compte rendu, fin, validation de durée | Calendrier jour/semaine, étapes « en route / arrivé », incidents et historique détaillé du ZIP à porter |
| Récurrences | Quotidiennes / hebdomadaires, jusqu’à 52 occurrences, prise en compte du changement d’heure | Modification / annulation d’une série entière et paramétrage du fuseau agence manquants |
| Espace intervenant | Portail distinct, visites affectées, coordonnées utiles pour les visites actives, démarrage / compte rendu / fin | Absences en libre-service, incidents et vues jour/semaine manquants |
| Espace client / proche | Portail existant de consultation et demande de prestation | Authentification du compte public CMS et du portail à unifier ; réservation guidée, report / annulation autonome, calendrier ICS, avis et documents à raccorder |
| Tarification | Calcul entier en centimes, prix figé, durée validée | Arrondi au quart d’heure, majorations jour/heure, remises, promotions et détail TVA/acompte du moteur du ZIP non portés |
| Comptabilité | Réutilisation de la facturation centrale : brouillon par visite terminée et validée | Le bouton mensuel crée jusqu’à 100 brouillons de visites, pas une facture consolidée par client et par mois |
| Paiements | Infrastructure Stripe de Studio OS existante | Pas de parcours d’acompte relié à `home_visits`, ni de rapprochement intervention / acompte / solde / remboursement |
| Notifications | Notifications internes de gestion ; démarrage et fin d’intervention tracés | Rappels J-1 et envois ciblés clients / proches / intervenants non raccordés aux visites |
| Fidélité / abonnements | Domaines communs de Studio OS disponibles | Événements de paiement Home Assistance, crédits d’heures et abonnements aux prestations non raccordés |
| CRM / support / automatisations | Modules communs à réutiliser | Contexte bénéficiaire / intervention, écrans et événements à relier plutôt que dupliquer les tables du ZIP |
| Site public | Nouveau template éditable `home-assistance`, ton et palette dédiés, compte de type services | Ce template est une composition de départ ; le catalogue public dynamique du domaine et la réservation guidée du ZIP restent à intégrer |
| Tableau de bord | Rubriques distinctes et compteurs des données chargées | KPI bornés aux 200 éléments chargés, pas agrégats globaux ; graphiques de rentabilité par prestation et cockpit d’anomalies manquants |
| Accessibilité / langues | Formulaires étiquetés, navigation clavier, interface responsive ; socle multilingue commun | Nouvelle interface métier en français, préférences simplifiées et parité des langues du ZIP à reprendre |
| Données personnelles / sécurité | RLS, actions serveur restreintes et audit | MFA des rôles et export/suppression à vérifier dans le parcours cible ; pas de validation réglementaire ou de traitement de données de santé effectuée |

## Modifications réalisées

1. Correction de la virgule manquante dans le SQL de vérification des disponibilités : elle empêchait la bonne exécution de la recherche et pouvait faire disparaître tous les créneaux.
2. Extraction de ce contrôle dans `scheduling.ts`, partagé par recherche, planification, affectation et report ; contrôle du profil actif et de son appartenance à l’équipe.
3. Façade publique `src/features/home-assistance/public.ts` utilisée par les routes. Frontière ajoutée au vérificateur de modules.
4. Interface de gestion organisée en vue d’ensemble, bénéficiaires/proches, intervenants/disponibilités, prestations, interventions et facturation. Noms des intervenants affichés à la place des identifiants techniques dans les sélecteurs.
5. Nouveau template gratuit Home Assistance dans le CMS, avec textes propres au métier, illustration locale et composition éditable. Les blocs produits et vidéo illustrative sont masqués par défaut. Les textes, photos et tarifs de la cliente restent à renseigner.
6. Libellés métier des comptes et accueil adaptés ; les invitations Home Assistance ne proposent plus les rôles cuisine/bar. Les codes historiques des rôles et leurs droits restent compatibles : un libellé ne crée pas une qualification de soignant.
7. Portail personnel accessible depuis le profil du poste de travail Home Assistance. Le serveur identifie les fiches intervenant du compte connecté ; l’interface de rapport est réservée à ses visites affectées.
8. Migration additive `186_home_worker_portal.sql` : démarrer une visite confirmée, terminer après compte rendu et durée déclarée, audit et notification ; lecture du bénéficiaire limitée aux visites confirmées/en cours affectées. Aucun droit UPDATE général supplémentaire sur les visites.
9. Le formulaire de gestion ne vide plus les données saisies avant de connaître le résultat de l’enregistrement.

## Architecture : conserver un monolithe modulaire

Le domaine Home Assistance reste propriétaire des bénéficiaires, autorisations des proches, intervenants, disponibilités et visites. Il n’introduit pas une seconde base de clients, de factures ou de paiements.

| Responsabilité | Propriétaire | Contrat à respecter |
| --- | --- | --- |
| Organisations, comptes, rôles | Core / plateforme | Appartenance et droits contrôlés côté serveur, vocabulaire contextuel |
| Dossiers, proches, intervenants | Home Assistance | Lectures filtrées par bénéficiaire, affectation et établissement |
| Planning et cycle d’intervention | Home Assistance | Contraintes transactionnelles, tarif figé, comptes rendus audités |
| Factures et avoirs | Billing | Création via façade publique, documents centraux |
| Acomptes / remboursements | Payments | Futur lien explicite avec les visites ; confirmation par webhook idempotent |
| Notifications et rappels | Events / Messaging | Événements métier et tâches persistantes, destinataires autorisés |
| Présentation publique | CMS | Template éditable ; lecture publique dédiée du catalogue, aucune lecture publique des dossiers |
| CRM, support, fidélité, RH | Modules communs | Référencer les visites ; ne pas recopier le schéma autonome du ZIP |

Les rubriques de l’écran sont une première séparation ergonomique. Elles ne constituent pas encore des sous-modules installables indépendamment ni des permissions granulaires nouvelles. La prochaine évolution peut introduire des capacités « dossiers », « planning », « équipe », « facturation » avec dépendances déclarées, côté serveur et dans la navigation.

## Suite de migration nécessaire pour atteindre la parité

1. Unifier l’identité client CMS / portail, rendre l’inscription exploitable par un nouveau client, exposer le catalogue public et la réservation progressive avec prix serveur et disponibilités réelles.
2. Porter les règles tarifaires et le scoring d’affectation ; compléter disponibilités hebdomadaires, demandes d’absence, incidents et réaffectation.
3. Relier acomptes Stripe, annulations, remboursements et facturation mensuelle consolidée aux visites, avec essais idempotents.
4. Câbler les événements vers clients, proches autorisés et intervenants : confirmations, reports, rappels, comptes rendus.
5. Raccorder les modules communs CRM, support, fidélité, documents, exports, langues et abonnements ; ne pas annoncer les fonctions encore absentes du ZIP comme déjà livrées.
6. Préparer l’agence de la cliente, renseigner ses contenus et tarifs, appliquer les migrations sur l’environnement cible et vérifier les parcours avec de vrais comptes de test.

Le ZIP lui-même indique comme non livrés : achat d’abonnements et consommation automatique de leurs heures, SMS, push, passkeys, IA, interface multi-agences, parrainage, marketing automatisé, optimisation de tournées et interface d’upload documentaire. Ce ne sont donc pas des fonctions perdues lors de l’intégration.

## Vérification et limites

Tests ciblés : domaine, disponibilités et compétences, suspension intervenant, RLS client/proche/intervenant, transitions autorisées/refusées, accès au domicile pendant la visite, templates et conservation des personnalisations, espaces de compte et vocabulaire métier. Exécution avec PGlite ; aucune base cliente distante modifiée.

Les migrations 180 et 182 ainsi que de nombreux fichiers de facturation/authentification étaient déjà modifiés au début du travail ; leurs changements préexistants ont été conservés.

Le contrôle des frontières de modules reste en échec global : 511 violations héritées, aucune ajoutée par cette intervention (comparaison avec le script d’origine). Le contrôle des couches passe. Le code est vérifié localement, sans déploiement, sans migration distante ni validation navigateur des nouveaux écrans locaux.
