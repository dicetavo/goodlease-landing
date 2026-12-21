# GoodLease — Site public & landing (`goodlease.fr`)

Site statique **Astro 5 + Tailwind**, déployé sur **Cloudflare Pages**. Il sert :

1. la **landing produit** (fidèle au design de l'app Flutter — police Inter, bleu `#1675F3`) ;
2. toutes les **pages légales et d'aide** vers lesquelles l'app GoodLease redirige
   (`openGoodleasePage` dans `lib/utils/web_links.dart`).

## Développement

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # génère dist/
npm run preview    # sert dist/ localement
npm test           # build + tests des routes Cloudflare, du proxy et du consentement
```

## Réserver et payer sur le web

Depuis une annonce au tarif journalier, « Réserver en ligne » ouvre le choix des dates
et de la quantité. Le serveur calcule le prix, les frais et la caution. Une modification
du total, de la caution ou du mode d’acceptation impose un nouveau devis. La carte est
saisie dans le formulaire Stripe. Les forfaits week-end et tarifs à la semaine ou au
mois restent hors de ce parcours.

### Avant la mise en ligne

1. Livrer d’abord le backend GoodLease avec la migration
   `V20261221_01__booking_deposit_snapshot.sql` et les routes authentifiées
   `POST /api/bookings/web/{quote,prepare,deposit}`. Les routes existantes
   `/api/bookings/confirm` et `/api/bookings/abandon` règlent le statut final.
2. Vérifier la clé publique Stripe du backend et les webhooks dans un environnement
   de test. Utiliser une API de test pour `GOODLEASE_API_BASE_URL` sur la prévisualisation.
   Par défaut, le proxy cible la production. Aucune clé secrète Stripe ne va dans le site.
3. Exécuter `npm test` puis `npm run test:inscription` (WebKit installé via
   `npx playwright-core install webkit`). Les tests de navigateur simulent Stripe et l’API.
   En mode test Stripe, contrôler aussi le 3D Secure du loyer puis de la caution, le refus,
   la reprise après coupure, la réponse du loueur et la libération ou le remboursement.
4. Vérifier la planification du contrôle des empreintes côté serveur. Après expiration,
   le locataire autorise une nouvelle empreinte dans **Mes locations**. La couverture
   reste interrompue tant que cette autorisation manque. Tester la remise bloquée
   puis le renouvellement sans second paiement du loyer.
5. Relire les pages d’aide, de confidentialité et de cookies avant publication.

### Mesurer les sorties du parcours

Les cinq événements `booking_*` décrits dans `docs/TRACKING_PLAN.json` utilisent le
consentement statistique. Vérifier leur réception dans GA4 en prévisualisation.
Pour obtenir un bilan par dernière étape, exporter les événements GA4 au format
JSON Lines avec `event_name`, `event_timestamp` en microsecondes et `event_params`
contenant les paires `key` et `value.string_value` pour `attempt_id`, `booking_step` et `reason`.

```bash
node --experimental-strip-types scripts/booking-report.mjs < events.ndjson
```

Le rapport compte chaque tentative une fois. Il distingue les fermetures explicites,
les refus, les interruptions après 30 minutes, les paiements à vérifier, les demandes
en attente du loueur et les confirmations. L’identifiant aléatoire reste en mémoire
jusqu’à la fin de la tentative ou au rechargement. Le refus des statistiques, les
blocages réseau et les fermetures brutales limitent la mesure. Seul le backend
confirme une conversion financière.

## Pages (les slugs matchent l'app Flutter — ne pas les renommer)

| URL | Contenu | Lié depuis l'app |
|---|---|---|
| `/` | Landing (hero + waitlist, comment ça marche, loueurs, locataires, sécurité, captures) | — |
| `/contact` | Formulaire de contact + coordonnées support | ✅ |
| `/faq` | Questions fréquentes (accordéons) | ✅ |
| `/securite` | Sécurité du bail | ✅ |
| `/resolution-des-litiges` | Médiation CM2C, CEC (pas d'ODR) | ✅ |
| `/confidentialite` | Politique de confidentialité (RGPD) | ✅ |
| `/mentions-legales` | Mentions légales | ✅ |
| `/regles-de-contenu` | Règles de contenu / DSA | ✅ |
| `/supprimer-mon-compte` | Suppression de compte (exigence Apple 5.1.1.v) | ✅ |
| `/cgs` | Conditions générales de service | footer |
| `/cookies` | Préférences cookies | footer |
| `/a-propos/` | Entreprise, services et catalogue actuel | footer |
| `/louer-son-materiel/` | Mise en location pour les propriétaires | footer |

> Les slugs proviennent de `web_links.dart` et **font foi** (ils diffèrent volontairement du
> brief initial). Si l'app ajoute un lien, ajouter la page correspondante ici.

## Formulaires (waitlist + contact)

Les formulaires postent vers des **Cloudflare Pages Functions** (`functions/api/waitlist.ts`,
`functions/api/contact.ts`) qui relaient vers **Brevo** en gardant la clé API côté serveur.
Tant que les variables d'env ne sont pas définies, les endpoints répondent `200` sans rien
envoyer (mode démo — l'UI fonctionne). Variables à définir dans Cloudflare Pages
(*Settings → Environment variables*) :

- `BREVO_API_KEY` — clé API Brevo v3
- `BREVO_WAITLIST_LIST_ID` — id de la liste waitlist
- `BREVO_NEWSLETTER_LIST_ID` *(optionnel)* — id de la liste newsletter
- `CONTACT_TO` *(défaut `support@goodlease.fr`)*, `CONTACT_FROM` *(défaut `contact@goodlease.fr`)*

## Contribuer

`main` contient le code en ligne sur goodlease.fr, et toute fusion sur `main` est mise en ligne
automatiquement. La branche est donc protégée : une modification passe par une pull request,
approuvée par le mainteneur du dépôt, avec les tests au vert.

1. Partir de `main` à jour et créer une branche, par exemple `git switch -c blog/mon-article`.
2. Travailler en local avec `npm run dev`, puis lancer `npm test` avant de pousser
   (Node 22 ou plus récent).
3. Ouvrir une pull request vers `main`. Les tests se lancent tout seuls ; le mainteneur relit et
   approuve. Un commit ajouté après l'approbation demande une nouvelle relecture.
4. Une fois la pull request fusionnée, le site est déployé dans les minutes qui suivent
   (section « Déploiement »).

Git ignore les fichiers Markdown du dépôt (notes locales), sauf ce `README.md` et tout ce qui se
trouve sous `src/`. Les contenus rédigés en Markdown, comme des articles, se placent donc dans `src/`.

## Blog

Les articles sont des fichiers Markdown dans `src/content/blog/` (un fichier = un article, le nom du
fichier donne l'URL `/blog/<nom>/`). En-tête obligatoire : `title`, `description`, `date`, `category` ;
facultatif : `keyword`, `cta` (`label` + `href`), `draft`.

- Un article n'est publié qu'à partir de sa `date`, **au moment du build**. Le site est reconstruit
  chaque matin à 5 h 17 UTC (6 h 17 à Paris en hiver, 7 h 17 en été), puis une seconde fois deux
  heures plus tard, et mis en ligne dès qu'un article a atteint sa date. Pour paraître le jour
  prévu, l'article doit être fusionné sur `main` avant ce matin-là et porter une heure antérieure
  à 6 h, heure de Paris.
- `draft: true` le masque quelle que soit la date.
- Préversion avec les articles programmés : `BLOG_SHOW_SCHEDULED=1 npm run build`, puis déploiement
  sur une branche de préversion (jamais `--branch=main` avec cette variable).
- `/blog/` et les articles sont ajoutés automatiquement à `sitemap-index.xml`.

## Déploiement — Cloudflare Pages

Le projet Pages `goodlease-landing` est alimenté en **Direct Upload** par GitHub Actions
(`.github/workflows/deploiement.yml`). Le workflow construit le site, lance les tests, envoie
`dist/` et les Functions avec wrangler, puis vérifie que goodlease.fr sert bien le nouveau build.
Il se déclenche :

- à chaque push sur `main`, donc à chaque fusion de pull request ;
- chaque matin, pour le blog : ce passage ne déploie que si un article arrivé à sa date manque
  encore sur le site ;
- à la main, depuis l'onglet Actions (« Run workflow » sur `main`).

Le jeton Cloudflare et l'identifiant de compte sont des secrets de l'environnement GitHub
`production`, utilisable depuis `main` uniquement. Les identifiants publics de mesure
(`PUBLIC_GTM_ID`, `PUBLIC_GA4_ID`, `PUBLIC_META_PIXEL_ID`) sont des variables du dépôt : le workflow
s'arrête s'il en manque un, pour ne pas mettre en ligne un site sans mesure d'audience.

Une préversion se publie à la main, depuis un poste qui possède le jeton Cloudflare
(`.cloudflare.env`, non versionné) :

```bash
npm run build
set -a; . ./.cloudflare.env; set +a
npx wrangler pages deploy dist --project-name=goodlease-landing --branch=ma-preversion --commit-dirty=true
```

- Un nom de branche autre que `main` publie sur `https://<branche>.goodlease-landing.pages.dev`,
  sans toucher à la production. Un déploiement manuel avec `--branch=main` serait remplacé par le
  contenu de `main` au passage suivant du workflow.
- `astro build` échoue parfois sur une assertion native sans rapport avec le code : relancer la
  commande. Le workflow réessaie tout seul.
- Les variables du projet Pages (Brevo, liens Android) sont enregistrées en `secret_text` :
  un déploiement Direct Upload efface les variables `plain_text`.
- GitHub suspend les passages programmés d'un dépôt public resté 60 jours sans activité ; ils se
  réactivent dans l'onglet Actions.

### Domaine & DNS

- Dans le projet Pages : **Custom domains → Add** `goodlease.fr` puis `www.goodlease.fr`.
- Le DNS est géré par **Cloudflare** ; les domaines `goodlease.fr` et `www.goodlease.fr` sont
  associés au projet Pages. La redirection de `www` vers le domaine principal est une règle Cloudflare.
- **Les e-mails restent gérés par OVH** même si le DNS passe sur Cloudflare (conserver les
  enregistrements MX/SPF/DKIM/DMARC OVH).

## Analytics

Les fournisseurs marketing sont désactivés tant que leurs identifiants sont vides. Copier
`.env.example` dans `.env`, renseigner les identifiants publics nécessaires, puis reconstruire.
Ces valeurs doivent être présentes **pendant le build** : les variables du dépôt GitHub pour la
production, le fichier `.env` en local. Les définir dans le dashboard Pages ne modifie pas les
fichiers JavaScript déjà construits.

- `PUBLIC_GTM_ID` : conteneur Google Tag Manager. Il prend la priorité sur les intégrations directes.
- `PUBLIC_GA4_ID` et `PUBLIC_META_PIXEL_ID` : intégrations directes en l'absence de GTM.
- Plausible reste configurable par `analytics.plausibleDomain` dans `src/config.ts`.

Le bandeau propose Accepter, Refuser et Personnaliser avec la même présentation, conserve les
choix six mois et permet leur modification sur `/cookies/`. Les quatre consentements Google
Consent Mode v2 sont initialement refusés. Aucun script Google/Meta n'est chargé avant accord.
La solution locale de consentement n'est pas une CMP certifiée Google/TCF ; une CMP commerciale
peut être intégrée après choix du fournisseur et de son compte.

**GTM** : avant activation, configurer et vérifier les contrôles de consentement de chaque tag,
les déclencheurs et l'absence de doublon GA4. Par prudence, le conteneur actuel n'est chargé que
si les deux finalités sont acceptées. Avec les intégrations directes, les finalités sont
indépendantes. Pour GA4 via GTM, utiliser les variables de couche de données `page_location`
et `page_referrer`, limiter la durée du cookie à 13 mois et désactiver son renouvellement.
Avec Meta, désactiver les événements automatiques et le rapprochement automatique des données
de formulaires dans le compte. Les clés secrètes serveur ne doivent jamais porter `PUBLIC_`.

Événements branchés : `view_item`, `search`, `sign_up` après activation du compte par e-mail,
`listing_published` après confirmation de la disponibilité, `app_store_click` et
`booking_app_handoff`. Ils ne contiennent aucun DTO de compte, champ de formulaire, message,
adresse précise ou GPS. Les recherches sont mesurées par filtres/indicateurs sans transmettre
le texte saisi. Les UTM utiles sont conservés et les paramètres d'URL arbitraires sont exclus.

Le retour d'Achour du 10 octobre confirme 21 lignes dans le plan app/backend, dont une mesure
d'abandon à calculer, et 10 propositions séparées. Le dictionnaire local est dans
`docs/TRACKING_PLAN.json`. Les événements web restent un périmètre distinct : `platform=web`,
et `destination_platform` indique le store ciblé. Meta utilise `PageView`, `ViewContent` et
`CompleteRegistration` pour ces actions réelles, les autres événements restant personnalisés.
La réception visible de chaque événement doit être vérifiée séparément de son installation.

Les conversions financières viennent du backend, sur confirmation du paiement réel ; le site
ne déclare aucune conversion payée sur un simple clic. Firebase Analytics est intégré à la version
mobile 1.0.9 sous consentement facultatif. Le backend GA4 Measurement Protocol est déployé en dev
et prod avec trois flux (iOS, Android, web), secrets dans Secret Manager, signature Stripe vérifiée
et déduplication transactionnelle. Un ajout réel au panier dev a passé le validateur strict Google.
La disponibilité du nouveau binaire et la réception des conversions complètes restent à vérifier.
Meta CAPI et les SDK publicitaires mobiles ne sont pas activés.

Références : [Consent Mode Google](https://developers.google.com/tag-platform/security/guides/consent)
et [règles de consentement CNIL](https://www.cnil.fr/fr/cookies-et-autres-traceurs/que-dit-la-loi).

## Catalogue public et SEO

Les **Pages Functions** rendent les annonces, catégories et villes dans le HTML serveur.
`npm run dev` et `npm run preview` ne font pas tourner ces fonctions. Pour les vérifier localement :

```bash
npm run build
npx wrangler pages dev dist --port 8788
```

- `/catalogue` : hub des catégories et des zones.
- `/location-{categorie}` : sélection par catégorie, texte éditorial et FAQ visible/structurée.
- `/location-{categorie}/{ville}` et `/location-materiel/{ville}` : sélections par communes.
- `/location-materiel-mariage` : catégories adaptées à une réception de mariage.
- `/materiel/{titre-ville-id}` : URL descriptive pour l'indexation. Les anciens titres redirigent.
- `/annonce/{id}` : partage mobile stable, toujours accessible ; canonical vers la fiche descriptive.

Les catégories de l'API gardent leurs identifiants. Les anciens slugs `structures`, `reception`
et `textile` redirigent vers `tentes-barnums`, `decoration` et `nappes-linge-de-table`.
La sélection vaisselle utilise les annonces de réception qui mentionnent ces équipements ;
elle ne crée pas de nouvelle catégorie dans l'API.

Les zones et leurs communes sont définies dans `src/server/catalogue-content.ts`.
Elles ne représentent pas un rayon de 15 km. Les sélections de moins de trois annonces
restent consultables en `noindex` et sont exclues du sitemap. Le catalogue global reste indexable.
`sitemap-catalogue.xml` contient les fiches descriptives et les sélections indexables ;
`lastmod` n'est ajouté que lorsque l'API fournit une date de modification fiable pour la sélection.
L'API réelle expose actuellement `createdAt` mais pas encore `updatedAt`/`lastModifiedAt`.

Les photos du bucket public GoodLease sont servies sous `/images/catalogue/uploads/…` et mises
en cache à l'edge. Le proxy autorise uniquement ce bucket, les formats d'image prévus et 20 Mo
par fichier. Les originaux restent dans S3 ; ce cache ne remplace pas une migration ni un
redimensionnement des images en amont.

Les liens internes statiques utilisent le slash final ; les pages dynamiques le retirent par 301.
Le 404 générique est en `noindex` sans canonical, et `/app` conserve son `noindex`.
`/llms.txt` fournit des références sur le service ; il ne garantit pas une visibilité dans les moteurs IA.
La balise Search Console existante est conservée. La soumission du sitemap et le réglage
Cloudflare AI Crawl Control restent à vérifier dans les comptes administrateurs.

## À compléter (actions hors-code)

- [ ] Choisir et activer les fournisseurs marketing, puis valider les conversions réelles.
- [ ] Vérifier la soumission du sitemap à Search Console et Bing, et les règles de crawl Cloudflare.
- [ ] Faire relire les ajouts à la confidentialité postérieurs à la validation de juin 2026.
- [ ] Finaliser l'adhésion à **CM2C**, médiateur déjà nommé dans les conditions générales.
- [ ] Recouper la clé de TVA avec le mémento fiscal à réception.

## Design

Tokens repris de l'app Flutter dans `tailwind.config.mjs` (couleurs, rayons, ombres) et
`src/styles/global.css`. Logo : `public/mark.svg` (glyphe « G » extrait de la charte) + wordmark
Inter dans `src/components/Logo.astro`.
