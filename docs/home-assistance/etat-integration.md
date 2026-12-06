# Home Assistance dans Studio OS — état au 2 décembre 2026

Le ZIP `exemples/home_assistance.zip` et la bêta `https://homeassistance-beta.vercel.app/fr` ont servi de référence. Le domaine reste intégré au monolithe Studio OS ; il ne crée pas une application ou une base de comptes parallèle.

## Parcours raccordés

| Domaine | Comportement implémenté |
| --- | --- |
| Site public | Template CMS gratuit Home Assistance, palette et contenu propres au métier, catalogue public dynamique `/r/[établissement]/accompagnement`, entrée vers le compte vérifié |
| Comptes | Même identité vérifiée que le CMS ; l’inscription d’un bénéficiaire ne crée aucune appartenance d’équipe ni aucun rôle administrateur |
| Bénéficiaires | Création, modification, archivage, adresses supplémentaires, préférences, langue et intervenant préféré |
| Proches | Invitation liée à une adresse e-mail, jeton conservé sous forme de hash, expiration à 7 jours, acceptation avec le compte invité, révocation ; droits limités au bénéficiaire désigné |
| Équipe | Intervenants, compétences, langues, zone, capacité hebdomadaire, coût horaire ; vocabulaire et invitations adaptés au métier |
| Planning | Disponibilités datées et hebdomadaires, absences demandées puis approuvées/refusées, recherche en heure locale, préavis, plafond hebdomadaire, tampon entre visites et verrou concurrent sur l’intervenant |
| Affectations | Proposition tenant compte de la continuité, de la préférence, de la langue, de la charge et des coordonnées lorsqu’elles sont renseignées ; confirmation humaine conservée |
| Réservations | Parcours besoin → créneaux réels → prix serveur → demande ; clé d’idempotence, report et annulation client selon le délai configuré |
| Récurrences | Création quotidienne ou hebdomadaire, conservation de l’heure locale lors des changements d’heure ; annulation des prochaines visites d’une série |
| Intervention | Étapes en route, arrivé, démarré, terminé ; durée déclarée, validation par le responsable, historique et audit |
| Rapports | Compte rendu de réalisation, rapports complémentaires partageables, incidents et points d’attention privés |
| Prix | Arrondi en minutes, minimum de durée, déplacement, majorations jour/heure, remises fixes/pourcentage/durée, codes promotionnels, TVA et acompte ; historique tarifaire et snapshot sur la visite |
| Factures | Brouillon par visite ou regroupement mensuel par client, 100 lignes au plus par document ; émission et avoirs dans Billing ; PDF d’une facture émise accessible uniquement au client autorisé |
| Acomptes | Checkout Stripe Connect, montant déterminé côté serveur, signature du webhook, traitement par worker et déduplication des événements ; déclaration explicite d’encaissement espèces/virement |
| Rapprochement | Affectation d’un acompte encaissé à sa facture émise une seule fois ; remboursement Stripe complet avec restitution du transfert et de la commission, confirmation par webhook |
| Forfaits | Forfaits validés commercialement, souscriptions déclarées par l’agence et réglées séparément, périodes non superposées, registre des minutes couvertes ; déduction lors de la validation, déplacement conservé et plafond hebdomadaire partagé entre bénéficiaires d’un même client |
| Fidélité | Registre commun de points : attribution sur acompte réel, reprise lors du remboursement, portefeuille de récompenses ; utilisation d’un bon personnel dans une réservation et remise à disposition après annulation |
| Notifications | Boîte personnelle, compteur non lu, marquage comme lu, préférences de réception ; confirmations et rappels J-1 en outbox, e-mails via la messagerie commune, suivi des envois et reprogrammation |
| Support | Dossiers centraux liés au bénéficiaire, échanges client/équipe, résolution et clôture ; notes internes du support central séparées des messages visibles au client |
| Pilotage | Comptes globaux, durées à valider, montants et coût estimé par prestation ; export CSV protégé contre les formules de tableur |
| Espace personnel | Vues jour/7 jours/historique, calendrier ICS, avis après intervention, adresses, documents, export des données accessibles et demande de suppression à traiter par l’agence |
| Présentation | Interface responsive, taille de texte réglable, mode simplifié, catalogues FR/EN/ES/DE/SV, manifeste d’installation et indication hors ligne ; les données personnelles ne sont pas mises en cache pour un usage hors ligne |
| Modularité | Capacités réservation, proches, comptes rendus et facturation contrôlées côté serveur ; désactiver les comptes rendus conserve la déclaration de durée nécessaire à la fin de visite |

## Architecture et points d’entrée

- `src/features/home-assistance/public.ts` constitue la façade du domaine pour les routes et le worker.
- `booking.ts`, `scheduling.ts`, `pricing.ts`, `operations.ts`, `portal.ts`, `invoicing.ts`, `payments.ts`, `notifications.ts` et `documents.ts` répartissent les responsabilités.
- Les factures, avoirs et encaissements comptables restent dans Billing. Les points et les bons restent dans Commerce/Fidélité via son adaptateur public `home-loyalty.ts`.
- Les dossiers de support réutilisent `customer_support_cases` ; les échanges destinés au client sont distincts des notes internes.
- Les données sont rattachées à l’établissement et protégées par RLS, des clés de périmètre et des fonctions SQL restreintes. Les rôles techniques historiques sont conservés sans élargir les droits d’un intervenant.
- Les migrations nouvelles 186 à 194 sont enregistrées dans le moteur. Les migrations historiques 180 et 182 contenaient déjà des changements au début du travail et ont été préservées.
- Le cycle de retour arrière/remontée des factures a été adapté aux nouvelles références ; aucune descente n’a été exécutée sur une base distante.

## Règles à connaître

Le prix de réservation est calculé avant déduction éventuelle des heures d’un forfait. La déduction proportionnelle intervient sur la durée validée, hors déplacement. Aucun acompte n’est demandé aux souscriptions déclarées actives ; le forfait lui-même est contractualisé et réglé séparément. Il n’existe pas de souscription automatique Stripe Billing pour les forfaits à domicile.

Les factures sont créées en brouillon. Leur émission, les avoirs et le rapprochement comptable des remboursements restent des opérations du module de facturation. La rentabilité affichée utilise le coût horaire courant et les montants validés des interventions ; elle ne remplace pas les comptes globaux de l’établissement.

Le modèle de site est une composition éditable inspirée de la bêta. Les photos, textes de l’agence et traductions des contenus métier saisis doivent être renseignés par la cliente. Les nouveaux textes de gestion conservent le français lorsqu’aucune traduction n’est définie.

L’archive annonçait elle-même comme absents ou partiels : achats d’abonnements clients et consommation automatique de leurs heures, SMS/push, passkeys, IA, interface multi-agences, marketing prédictif, optimisation de tournées et interface d’upload documentaire. Les forfaits déclarés et leur registre d’heures ont été ajoutés ici ; les autres fonctions ne sont pas présentées comme des fonctions récupérées et prêtes en production.

## Activation sur l’environnement cible

Le code est préparé localement. Il faut appliquer les migrations avec le compte de migration, activer les modules communs nécessaires et renseigner l’agence, ses tarifs, ses qualifications et ses contenus. Ces changements n’ont pas été appliqués à une base cliente distante.

Les paiements nécessitent les clés Stripe, le webhook signé, un compte Connect actif et le worker. Les e-mails nécessitent Resend et un expéditeur configuré ; sans fournisseur disponible, le statut reste `skipped`, jamais `sent`. Les rappels et règlements asynchrones nécessitent le worker (`home_payment` dans le groupe critique ; `home_notify` en maintenance).

Aucun encaissement, remboursement réel ou envoi de messages à des clients n’a été déclenché pendant ce travail. Aucun déploiement n’a été effectué.

## Vérification

Les tests couvrent la migration complète, l’isolation des comptes et des établissements, les compétences, les absences, les collisions, les prix, l’idempotence des paiements, les transferts lors des remboursements, la facture mensuelle, le rapprochement unique, les invitations et leur révocation, le support, les préférences et les heures de forfait. La suite générale passe : **401 tests réussis, aucun échec**. TypeScript, ESLint ciblé sur les dernières interfaces modifiées et le contrôle des couches passent également. La dernière relance globale ESLint, restée sans sortie, a été interrompue ; une exécution globale précédente avait réussi. Le contrôle des frontières conserve les 511 infractions historiques du dépôt, sans nouvelle infraction liée à cette intégration.

La compilation webpack de production réussit, avec des avertissements de dépendances dynamiques dans les modules existants Guide et Factures. La prévisualisation reste bloquée par l’interdiction d’ouvrir un port local dans cet environnement : aucune validation visuelle finale en navigateur n’est revendiquée. Un avertissement existant du journal de sécurité apparaît pendant le test de récompense ; il ne fait pas échouer la transaction, mais cet enregistrement spécifique du journal reste à vérifier.
