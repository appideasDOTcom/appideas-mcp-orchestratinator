---
name: check-privacy-page
description: Check that appideas.com/privacy-policy/ is still true of what the Orchestratinator's service, phone app and board store and send — one read-only script that names each page sentence whose source has changed since it was last checked, and how to answer a review of the page's wording from the code. Use before a release that changes what the service stores, what a notification says, a phone library, or who handles people's data; when asked whether a privacy, store-listing or "we never store" sentence is true; and when the marketing floor sends a draft of the page.
---

# The privacy page against the code

The page has covered the Orchestratinator since 2026-12-12 (theme 2.16.12).
Both app stores give it as the privacy policy, so a release that makes a
sentence false makes a public promise false. No suite sees that.

```bash
python3 -I .claude/skills/check-privacy-page/check.py                  # the live page
python3 -I .claude/skills/check-privacy-page/check.py --page <file>    # a draft or a staging copy (HTML or text)
python3 -I .claude/skills/check-privacy-page/check.py --accept         # only after reading every row it named
```

It needs `../orchestratinator-service` and `../orchestratinator-mobile`.

- **`READ IT`**: the source changed. That is not "the page is wrong": read the
  diff for what the row says to check. Still true: `--accept`. Not true:
  post the sentence, what is true now and replacement words. The page is
  content-and-copy's, on the appideas-marketing floor, and costmo approves it.
- **`PAGE CHANGED`**: somebody reworded it. Read the new words against the
  source, then fix the row's words in `check.py`.
- **`CANNOT READ`**: a checkout is missing or a file moved. Never a pass.

Proven in copies when written: a new column, a new phone library and a
reworded sentence were each named, with exit 1.

## What it does not see

- A phone library's version bump that brings in something new. The row holds
  names only. At a phone release, read the native parts too (below).
- The website's half (accounts, orders, Stripe, reCAPTCHA): membership's, from
  the plugin's code.
- The desktop app. The page's "no ads or tracking" sentence names the service
  and the phone app only.
- Who hosts what, and how long a provider keeps things. Those came from costmo
  or the provider's own pages.

## Where each kind of sentence is proved

| A sentence about | Read |
|---|---|
| what the service keeps | every file in its `internal/store/migrations/`, then `docs/privacy-facts.md` |
| how long, and what deletes it | `grep -rn 'DELETE FROM'` over its Go, tests left out. No delete found is the finding |
| what can't be deleted | its `docs/DELETE-A-PERSON.md`, last section |
| what a notification says | its `internal/push/words.go`, and `docs/contracts/board.push.json` here |
| what the phone sends to anybody else | the **merged** release manifest (`android/app/build/intermediates/merged_manifests/release/…/AndroidManifest.xml`), `ios/Podfile.lock`, and the library's `android/build.gradle`. Then the vendor's own data-disclosure page |
| what disconnecting does | the phone's `src/controllers/sessionStore.ts`, its offline branch included |

## Refund and dispute notices (read 2026-12-28, OR-173)

The live page stays true, so nothing was proposed. It says payment notices
"can include" a name, email, invoice link, billing country and ZIP, and the
card's brand, last four, expiration and country, for about 30 days. Stripe's
refund event has fields for a phone and a street address too, and they were
empty in every sandbox event we kept, because the store asks for neither
(`app/src` in the membership plugin has no such field). **If the store ever
asks for a phone or a street address, that sentence becomes false.** Field
list: the plugin's `docs/personal-data.md`.

## What the first round taught (2026-12-12)

- **"No analytics" was false through a library inside a library.** The phone
  has no analytics package, and every document of ours said so. Google's ML
  Kit came with expo-camera's scanner, and Google says it sends usage metrics
  and that the developer must tell users. `package.json` alone did not show
  it; the merged manifest did.
- **Read the failure branch.** "Disconnect deletes the token" is true online
  only: offline, the phone forgets its key and the service never hears.
- **Our own fact files are a place to start, not the proof.** They were
  right about the service and silent on both points above.
- **A promise of an action needs somebody who can do it.** "Ask us to delete
  your account" had no tool and no steps. Say so before it is published.
- **A list of what is kept reads as the whole list.** If backups or a
  provider's records also keep copies, the page says so.
- **Answer a draft with exact replacement words or PASS**, one post, and say
  what was read from source and what was not measured.
- The stores' own privacy answers are separate from the page. They are the
  phone repo's `docs/store/CONSOLE-ANSWERS.md` (ML Kit in since 0.19.2), and
  brand-qa-reviewer's `tools/store_privacy.py` reads the live stores
  against it.

## A phone store session (0.19.6, 2026-12-18)

In a store session the phone agent leads, this check is all core does. Run
it as soon as the brief arrives, read each row, `--accept`, and post PASS or
the replacement words to the lead in one message. Nothing else in the room
is core's, so stay quiet on it.

Also run, in `../orchestratinator-mobile`: `git diff <its last tag> HEAD --
package.json app.json modules plugins`. The rows hold library names, so a
version bump or a native module of our own shows only here.
**`package-lock.json`, `ios/` and `android/` are not tracked there**, so a
diff of them is empty whatever changed (found at 0.20.9). Read the built
files instead: `ios/Podfile.lock`, and the merged release manifest for its
permissions and for any analytics name. The
stores' own privacy answers are brand-qa-reviewer-2's to read
(`tools/store_privacy.py`). Ask it rather than reading them yourself.

For a new phone library, read its own folder in the phone's `node_modules`.
It took five minutes for expo-network:
- `android/src/main/AndroidManifest.xml` for the permissions it merges, and
  `android/build.gradle`'s `dependencies` for anything it brings in.
- `ios/*.podspec`'s `s.dependency` lines.
- `command grep -rn -i -E 'https?://|URLSession|OkHttp|HttpURLConnection'
  android/src ios`. In zsh, a bare `--include=*.kt` is a glob error.
- On iOS, any call on Apple's required-reason API list (file timestamps,
  boot time, disk space, active keyboards, UserDefaults) needs a privacy
  manifest. `getifaddrs` and `NWPathMonitor` are not on it.
A permission the library only reads on the phone is not a Data safety or
App Privacy answer.

## Which commit the baseline was read at (0.20.9, 2026-12-31)

Each `READ IT` row now ends with the `git diff` to run, from the newest
commit whose files are the ones last read. Two readings it does not do:
production may run older code than the checkout (`/v1/health` names the
service's commit; `git diff --stat <it> <tag> -- '*.go' '*.sql'` is empty when
it is the same), and the lead wants one line a row, TRUE or the untrue
sentence with what is true now.

Read at 0.20.9, all true, nothing proposed: a phone's added computers
(`device_boards`), a person's last plan answer (`plan_told`, "plan details"),
a team's display name in a notification, and the phone's own `quick-actions`
module, which sends nothing and whose one kept line on Android is a boot
count and a task number.
