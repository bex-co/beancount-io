# Localized App Store release workflow

Beancount ships 13 in-app languages. Apple accepts 11 of those languages as
App Store metadata through 14 regional localizations:

| Runtime language   | App Store localization(s) | Notes                                                           |
| ------------------ | ------------------------- | --------------------------------------------------------------- |
| English            | `en-US`                   | Primary listing and fallback                                    |
| Simplified Chinese | `zh-Hans`                 | Native listing                                                  |
| Catalan            | `ca`                      | Native listing                                                  |
| German             | `de-DE`                   | Native listing                                                  |
| Spanish            | `es-ES`, `es-MX`          | Region-specific terminology and search intent                   |
| French             | `fr-FR`, `fr-CA`          | Region-specific terminology and search intent                   |
| Dutch              | `nl-NL`                   | Native listing                                                  |
| Portuguese         | `pt-BR`, `pt-PT`          | Region-specific terminology and search intent                   |
| Russian            | `ru`                      | Native listing                                                  |
| Slovak             | `sk`                      | Native listing                                                  |
| Ukrainian          | `uk`                      | Native listing                                                  |
| Bulgarian          | —                         | Apple offers no `bg` metadata; inherits primary `en-US` listing |
| Persian            | —                         | Apple offers no `fa` metadata; inherits primary `en-US` listing |

`metadata/store-locales.json` is the authoritative mapping. Do not map
Bulgarian or Persian to an unrelated storefront locale, and do not add extra
English variants solely to obtain more keyword fields.

## Positioning and terminology

Every locale tells the same supported story, in this order:

1. Financial clarity: net worth, spending, budgets, cash flow, and reports.
2. Ownership: real Beancount plain-text files with Git history and direct editing.
3. Accounting depth: double-entry postings, multiple books and currencies,
   investments, receipt capture, search, and filters.

Listing terminology follows the shipped translations under `src/translations/`.
Regional variants are intentional: Spain uses _informes_ and _flujo de caja_,
Mexico uses _reportes_ and _flujo de efectivo_; France uses _patrimoine net_ and
_trésorerie_, Canada uses _valeur nette_ and _flux de trésorerie_; Brazil uses
_arquivo_, _celular_, and _patrimônio_, while Portugal uses _ficheiro_,
_telemóvel_, and _património_.

The first three screenshot captions mirror the same hierarchy. Their sources
are the deterministic public demo ledger in `docs/marketing-showcase/webp/`—not
a signed-in contributor account. The renderer replaces visible UI labels with
the corresponding shipped strings from `src/translations/`, then adds each
storefront's native caption. `metadata/screenshots.json` owns locale, device,
story, caption, source, dimensions, and order.

## Prepare locally

Never start by editing the version currently in review. Wait for it to reach a
terminal store state, then prepare a subsequent version locally before pushing
the version bump to `main`:

```zsh
cd mobile

# Optional read-only baseline; pull into ignored tmp/ so approved work is not overwritten.
mkdir -p tmp/asc-baseline
asc metadata pull --app 1527950512 --version <current-version> \
  --platform IOS --dir tmp/asc-baseline --force --output table

yarn bump
# Replace every blank metadata/version/<new-version>/* whatsNew and the new
# fastlane/metadata/android/en-US/changelogs/<build>.txt placeholder.

yarn metadata:validate
yarn screenshots:build
yarn screenshots:validate
```

`yarn bump` keeps `package.json`, Expo, iOS, and Android versions in sync. It
scaffolds all 14 version-localization files from `metadata/version-template/`
and deliberately blanks every `whatsNew`; validation fails until all localized
release notes are fresh. The Android changelog path remains intact. Fastlane is
not an iOS metadata authority.

Generated screenshot PNGs and raw comparison renders are ignored. The build
creates 84 final Apple assets: 14 locales × `APP_IPHONE_65` and
`APP_IPAD_PRO_3GEN_129` × three ordered stories. It strips alpha and uses
Apple-accepted `1284×2778` and `2064×2752` output sizes. The release plan runs
`asc screenshots validate` against every one of the 28 locale/device sets as
the upstream preflight. Because Apple accepts the iPad dimensions for multiple
display-type aliases, the review manifest pins each asset to the exact device
declared in `metadata/screenshots.json` before planning.

## Review-gated App Store Connect changes

Authentication belongs in the system keychain, or ignored `.asc/` state. Never
print, copy, or commit a token, credential identifier, or review artifact.

The release helper separates every remote mutation. The exact version must be
repeated as the third argument for `create`, `approve`, `apply-metadata`, and
`apply-screenshots`:

```zsh
# 1. Explicitly authorize creation of the editable record. This copies only
# stable metadata from the prior live version, excludes release notes, and
# pre-creates the manifest's blank version-localization resources so ASC can
# plan app-info and version changes without a cross-resource creation race.
./scripts/app-store-release.sh create <new-version> <new-version>

# 2. Read-only remote diff plus local screenshot review artifacts.
./scripts/app-store-release.sh plan <new-version>

# 3. Inspect metadata/plan.md, metadata/keywords-plan.md, and
# screenshots/index.html under .asc/releases/<new-version>/. After operator
# approval, record the local approvals.
./scripts/app-store-release.sh approve <new-version> <new-version>

# 4. Apply the reviewed metadata first. This creates the version-localization
# resources that screenshot planning needs.
./scripts/app-store-release.sh apply-metadata <new-version> <new-version>

# 5. Generate and inspect screenshots/plan.md now that all locales exist remotely.
./scripts/app-store-release.sh plan-screenshots <new-version>

# 6. Apply only the separately reviewed screenshot replacement plan.
./scripts/app-store-release.sh apply-screenshots <new-version> <new-version>

# 7. Pull remote metadata into ignored tmp/ and verify metadata, keywords, and
# screenshot source checksums, dimensions, processing state, and order.
./scripts/app-store-release.sh verify <new-version>
```

The helper refuses a missing/non-editable version, missing review artifacts, or
an inexact confirmation. Screenshot application uses upstream `asc screenshots
plan` and `asc screenshots apply --confirm --replace`; no repository code
handles bearer tokens or App Store upload requests.

A replacement release can reuse a withdrawn version record in
`DEVELOPER_REJECTED`, which Apple permits editing, as well as a new record in
`PREPARE_FOR_SUBMISSION`. The same plans, approvals, exact-version confirmation,
and parity checks apply. Verification reads the current remote state into the
receipt; it never labels a withdrawn record as a new draft. Versions awaiting
or undergoing review remain blocked.

Diff `tmp/asc-parity-<version>/app-info/` and
`tmp/asc-parity-<version>/version/<version>/` against the canonical files. Also
list every remote screenshot set and verify locale, display type, processed
state, count, dimensions, and order. The `verify` action performs those checks
and writes `metadata/releases/<version>.json`, a non-secret staging receipt tied
to a SHA-256 digest of the exact canonical metadata, screenshot manifest, and
public source captures, shipped UI translations, and screenshot renderer. Only
after metadata, screenshot source checksums, and keyword parity are clean
should that receipt and the version bump reach `main`. The release workflow
rejects a missing or stale receipt before it starts the EAS build and
auto-submit for an untagged version.

## Google Play listing

Play coverage is defined by `runtimeToPlay` in `metadata/store-locales.json`:
16 storefronts cover all 13 runtime languages. `playToStore` reuses canonical
Apple copy/captions where a matching localization exists. Bulgarian (`bg`) and
Persian (`fa`) have their own Play captions, without changing Apple's fallback
policy. These are the intended targets; they do not prove the listing is live.

Before generating Play listing copy, pull the actual listing baseline with the
service account used by EAS Submit. Keep the key outside the repository or under
ignored `tmp/`; pass only its path:

```zsh
export GOOGLE_PLAY_SERVICE_ACCOUNT=/absolute/path/to/service-account.json
yarn play:baseline
```

The command prints each existing locale's text presence and phone/feature image
counts, and saves public listing text and image metadata to
`tmp/play-baseline/baseline.json`. Authentication uses Node's built-in RSA signing
and HTTP support. It creates an edit, reads the listing, and deletes the edit
without committing. Do not run it concurrently with another Play edit using the
same account. Authentication error output excludes response bodies and request
diagnostics. The baseline, key, and tokens must never be committed.

`yarn screenshots:build` also renders three 1080×1920 phone screenshots and one
1024×500 feature graphic per Play locale. `metadata/screenshots.json` holds the
Play display targets and Bulgarian/Persian captions alongside the existing Apple
stories. All generated PNGs remain ignored. Chromium renders the Play typography
and Persian UI overlays with Unicode shaping; ImageMagick produces opaque PNGs.
For Apple captions and demo overlays, Arial Unicode MS is preferred when
available. macOS runners can instead use Arial for Latin/Cyrillic and Heiti SC
for Chinese; the build rejects missing font coverage.
Current Homebrew installations need `imagemagick-full` for font discovery:
`brew install imagemagick-full`, then put `$(brew --prefix imagemagick-full)/bin`
on `PATH`. The CI job does this explicitly.
Set `CHROME_BIN` to a Chromium/headless-shell executable if needed. The renderer
otherwise looks for an existing Playwright headless-shell installation, then
Chrome on macOS or `chromium` on Linux. No browser package is installed by the
build. All image sources are embedded local public demo assets.

```zsh
yarn screenshots:build
yarn screenshots:validate
# Focused visual review during development:
LOCALE=fa DISPLAY_TYPE=phoneScreenshots yarn screenshots:build
LOCALE=bg DISPLAY_TYPE=featureGraphic yarn screenshots:build
```

The full validator checks both storefront matrices, filename order, dimensions,
and absence of an alpha channel. Review the phone sets and feature graphics at
their actual size before any upload. Play's locale codes and image requirements
are documented in [Google's localization guide](https://support.google.com/googleplay/android-developer/answer/9844778)
and [preview asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151).

### Generate, review, apply, verify

After inspecting the baseline, run `yarn play:generate`. This emits 16 public
`metadata/play/<locale>.json` files from the current `metadata/app-info` and
`metadata/version/<version>` inputs. Bulgarian and Persian canonical copy lives
in `metadata/play-source/` because Apple has no corresponding localizations.
Short descriptions combine subtitle and promotional text, trimmed to complete clauses where possible and otherwise at Unicode
word boundaries. `yarn metadata:validate` checks the 30/80/4000-character limits,
complete locale coverage, and generated-copy drift. Run generation after each
version bump or canonical listing edit; do not hand-edit generated Play files.

```zsh
yarn play:generate
yarn metadata:validate
yarn screenshots:build
yarn screenshots:validate
./scripts/play-release.sh plan-play
```

Planning is offline and needs no credential. It writes `tmp/play-release/plan.txt`
and `plan.json`, including every locale's text diff, image replacement counts,
ordered filenames and SHA-256 hashes. Inspect those artifacts and the images.
After operator authorization for the reviewed listing changes:

```zsh
./scripts/play-release.sh apply-play <plan-sha256>
./scripts/play-release.sh verify-play
```

The SHA-256 is printed by the plan command. Apply rejects stale local inputs or
a changed remote baseline. It replaces the phone screenshots and feature graphic,
updates title and descriptions while preserving existing videos, validates the
edit, and commits. It preserves other locale listings, image types, tracks, and
release notes. A review already in progress blocks the commit instead of being
cancelled. Failed pre-commit edits are abandoned; after a commit or uncertain
network outcome, inspect Play Console and use `verify-play` before retrying.
Never blindly rerun an uncertain commit.

Verification saves public remote state to `tmp/play-release/verification.json`
and compares all 16 locales' copy, image counts, checksums, and ordering. This
proves API parity, not public availability: check Play Console review/publishing
status and sample the localized public listings, including `bg` and `fa`, before
calling the listing live. Read the [Developer API edit lifecycle](https://developers.google.com/android-publisher/edits)
and [commit review behavior](https://developers.google.com/android-publisher/api-ref/rest/v3/edits/commit).

## Measurement

As of the 2026-08-24 baseline, live version `1.20260821.44` was
`READY_FOR_SALE` with only `en-US` and `zh-Hans` metadata. No existing App
Analytics report request was available, so no report was created or committed
during the read-only baseline. After the localized release, record only
thresholded aggregate impressions, product-page views, first-time downloads,
conversion, source type, and territory for a later 28-day comparison. Never
commit user-level analytics or private account data.

## The release that sells the plans

The first version that sells the beancount.io plans in the app
([ADR 001](../../docs/adrs/ADR001-mobile-billing.md), Rollout Plan step 5)
carries three pieces of store copy. Write them in at release time; nothing here
is submitted from the repository.

**Listing.** Every description closes with the optional subscriptions, named as
the plan sheet names them (`planPremium`, `planGrowth`, `planOrganization` in
`src/translations/`), and the Terms of Use and Privacy Policy links Apple asks
for with auto-renewable subscriptions. `yarn metadata:validate` refuses a
description, in any App Store or Play language, that still says the app has no
in-app purchases.

**App Review notes.** Paste this into App Store Connect, App Review Information,
Notes, and into Play Console's App access instructions. The demo account's
email and password go only in the store consoles' sign-in fields, never in this
repository. Before submitting, check that the demo account is on Free with no
subscription, so every plan is for sale to the reviewer.

```text
Beancount keeps double-entry ledgers as plain-text Beancount files on beancount.io. Sign in with the demo account in the sign-in fields. It is on the Free plan.

In-app purchases: five auto-renewable subscriptions in one group, the beancount.io plans:
- Premium: io.beancount.premium.monthly, io.beancount.premium.yearly
- Growth: io.beancount.growth.monthly, io.beancount.growth.yearly
- Organization: io.beancount.organization.monthly
Each raises the account's limits on ledgers, collaborators per ledger, entries per ledger, ledger size, and AI Assistant tokens a month. A plan belongs to the beancount.io account, so it also applies when that account signs in on beancount.io.

To find them, open Settings > Plan. It shows the current plan and, below it, every plan with its limits, price, and renewal terms, a Subscribe button for each, Restore purchases, and the Terms of Use and Privacy Policy links. Purchases made during review use the sandbox, which the server accepts.
```

Organization yearly is sold on beancount.io only, in both apps: its price is
above the App Store's standard price points, and the Android app never sold it
(ADR 001 D1). The App Store product `io.beancount.organization.yearly` stays
unpriced and is not attached to the version.

**Release notes.** The release ends the app's exemption from the Free plan's
limits, so every `whatsNew` says so, with the shipped terms for the plans and
the Settings path. The Android changelog takes the English line.

| Locale    | Release note                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `en-US`   | You can now subscribe to Premium, Growth, or Organization in the app, and restore a subscription in Settings > Plan. The app now has the same Free plan limits as beancount.io: 1 ledger, 1 collaborator per ledger, 1,000 entries and 100 MB per ledger, and 20,000 AI Assistant tokens a month. Nothing you already recorded is removed.                                                                                  |
| `zh-Hans` | 现在可以在 App 内订阅高级版、成长版或组织版，并在“设置 > 计划”中恢复订阅。App 现在与 beancount.io 采用相同的免费计划上限：1 个账本、每个账本 1 位协作者、每个账本 1,000 条记录和 100 MB，以及每月 20,000 个 AI 助手 token。你已记录的内容不会被删除。                                                                                                                                                                       |
| `ca`      | Ara pots subscriure’t a Premium, Creixement o Organització des de l’app i restaurar una subscripció a Configuració > Pla. L’app té ara els mateixos límits del pla gratuït que beancount.io: 1 llibre, 1 col·laborador per llibre, 1.000 assentaments i 100 MB per llibre, i 20.000 tokens de l’Assistent d’IA al mes. No s’elimina res del que ja has registrat.                                                           |
| `de-DE`   | Du kannst Premium, Wachstum oder Organisation jetzt in der App abonnieren und ein Abo unter Einstellungen > Plan wiederherstellen. Die App hat jetzt dieselben Limits des kostenlosen Plans wie beancount.io: 1 Hauptbuch, 1 Mitwirkender pro Hauptbuch, 1.000 Einträge und 100 MB pro Hauptbuch sowie 20.000 KI-Assistent-Tokens pro Monat. Bereits Erfasstes bleibt erhalten.                                             |
| `es-ES`   | Ahora puedes suscribirte a Premium, Crecimiento u Organización en la app y restaurar una suscripción en Configuración > Plan. La app tiene ahora los mismos límites del plan gratuito que beancount.io: 1 libro, 1 colaborador por libro, 1000 asientos y 100 MB por libro, y 20 000 tokens del Asistente de IA al mes. No se elimina nada de lo que ya has registrado.                                                     |
| `es-MX`   | Ahora puedes suscribirte a Premium, Crecimiento u Organización en la app y restaurar una suscripción en Configuración > Plan. La app tiene ahora los mismos límites del plan gratuito que beancount.io: 1 libro, 1 colaborador por libro, 1,000 asientos y 100 MB por libro, y 20,000 tokens del Asistente de IA al mes. No se elimina nada de lo que ya registraste.                                                       |
| `fr-FR`   | Vous pouvez désormais vous abonner à Premium, Croissance ou Organisation dans l’app et restaurer un abonnement dans Paramètres > Forfait. L’app applique maintenant les mêmes limites du forfait gratuit que beancount.io : 1 grand livre, 1 collaborateur par grand livre, 1 000 écritures et 100 Mo par grand livre, et 20 000 jetons de l’Assistant IA par mois. Rien de ce que vous avez déjà saisi n’est supprimé.     |
| `fr-CA`   | Vous pouvez désormais vous abonner à Premium, Croissance ou Organisation dans l’appli et restaurer un abonnement dans Paramètres > Forfait. L’appli applique maintenant les mêmes limites du forfait gratuit que beancount.io : 1 grand livre, 1 collaborateur par grand livre, 1 000 écritures et 100 Mo par grand livre, et 20 000 jetons de l’Assistant IA par mois. Rien de ce que vous avez déjà saisi n’est supprimé. |
| `nl-NL`   | Je kunt nu in de app een abonnement nemen op Premium, Groei of Organisatie en een abonnement herstellen via Instellingen > Abonnement. De app heeft nu dezelfde limieten van het gratis abonnement als beancount.io: 1 grootboek, 1 medewerker per grootboek, 1000 boekingen en 100 MB per grootboek, en 20.000 AI-assistenttokens per maand. Wat je al hebt vastgelegd, blijft bewaard.                                    |
| `pt-BR`   | Agora você pode assinar Premium, Crescimento ou Organização no app e restaurar uma assinatura em Configurações > Plano. O app passa a ter os mesmos limites do plano gratuito do beancount.io: 1 livro, 1 colaborador por livro, 1.000 lançamentos e 100 MB por livro, e 20.000 tokens do Assistente de IA por mês. Nada do que você já registrou é removido.                                                               |
| `pt-PT`   | Já pode subscrever o Premium, Crescimento ou Organização na app e restaurar uma subscrição em Configurações > Plano. A app passa a ter os mesmos limites do plano gratuito do beancount.io: 1 livro, 1 colaborador por livro, 1000 lançamentos e 100 MB por livro, e 20 000 tokens do Assistente de IA por mês. Nada do que já registou é removido.                                                                         |
| `ru`      | Теперь в приложении можно оформить подписку «Премиум», «Рост» или «Организация» и восстановить подписку в разделе «Настройки» > «Тарифный план». В приложении теперь действуют те же лимиты бесплатного тарифного плана, что и на beancount.io: 1 книга, 1 участник на книгу, 1000 записей и 100 МБ на книгу, а также 20 000 токенов ИИ-ассистента в месяц. Всё, что вы уже записали, сохраняется.                          |
| `sk`      | V aplikácii si teraz môžete predplatiť Prémium, Rast alebo Organizáciu a predplatné obnoviť v časti Nastavenia > Plán. Aplikácia má teraz rovnaké limity bezplatného plánu ako beancount.io: 1 kniha, 1 spolupracovník na knihu, 1 000 záznamov a 100 MB na knihu a 20 000 tokenov AI asistenta mesačne. Nič, čo ste už zaznamenali, sa neodstráni.                                                                         |
| `uk`      | Тепер у застосунку можна оформити підписку «Преміум», «Зростання» або «Організація» і відновити підписку в розділі «Налаштування» > «План». У застосунку тепер діють ті самі ліміти безкоштовного плану, що й на beancount.io: 1 книга, 1 учасник на книгу, 1000 записів і 100 МБ на книгу, а також 20 000 токенів ШІ-асистента на місяць. Усе, що ви вже записали, зберігається.                                           |

**Deploy order.** The backend keeps the app's exemptions until
`MOBILE_PLAN_LIMITS=true` is set on it
([backend README](../../backend-cluster/backend-v2/README.md)). Set it only
after this release is live in both stores, never before: an older app would
meet the limits with no way to buy a plan.
