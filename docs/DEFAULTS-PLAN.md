# Shared answer defaults (built in betaR 1.3.0)

## Status (2026-11-29)

Built: phases 1 to 3, and of phase 4 the per-site switch and the dry-run
report.

- romva.space (backend `826efc7`, on dev): the tables, the calls below (409 on
  a clash, History, admin restore, saved answers, the encrypted job-site
  password), token access to its own Profile. Migration
  `20261129100000_profile_apply_defaults`: live after the VPS's `update.bat`.
  Until then betaR keeps the answers in this Chrome, as 1.2.0 did.
- betaR 1.3.0: the Defaults tab, the sync (`apply/defaults.js`), the Q&A for
  every site (33: the confirmed answers and altv's "not set yet" list), the
  twelve sites' forms, each site's own answers and questions in the Autofill,
  Auto-submit / Dry run / Off per site (every site starts in Dry run), the
  dry-run report under Needs you, 1.2.0's Answers moved up.

Study (betaR 1.5.0, backend `78b3b16`, frontend `d6893b0`, 2026-11-29): per job
site, auto apply sends each filled page's questions to romva.space (table
`profile_learned_fields`, POST/GET/PATCH/DELETE `…/apply-defaults/learned`),
listed as possible Q&A on betaR's site pages and on romva.space's Edit Profile
→ Job sites (Study and Auto-submit switches there too). Used to fill only once
added to a site's Q&A with an answer.

Not built yet: "Save this form for testing" and the per-field checks on saved
real forms (phase 4), dry runs on real job sites (needs real applications),
the Defaults on romva.space's Profile page and in the Qt app (phase 5), a
Restore button on romva.space (the API is there; betaR's token cannot restore).

Mockup: `docs/mockup/defaults-mockup.html` (open it in any browser): a
clickable Defaults page, the first load, the clash review, and this plan. Also
on https://claude.ai/artifact/96ThnbpmRQJfdK7HDvtg2m (only the claude.ai
account that made it can open that link).

Each job site gets a **default form** in its own words. Pasting the token fills
it from the Profile; bidders edit it on the dashboard's new **Defaults** tab;
**Save** sends it to romva.space as JSON, and every other betaR on that Profile
loads the same answers.

## Which answer a form gets (first one that has it)

1. **This application**: its Resume and cover letter PDFs, the top job on its
   Resume, the salary range in its job post.
2. **This site's own answer** (Workday's "How Did You Hear About Us?" = Indeed).
3. **A saved answer**: the same question answered before (Save to profile).
4. **Common answers**: work eligibility, EEO, education, remote work, more.
5. **The Profile**: name, email, phone, address, links (with any change made
   for forms on the Personal info page).
6. **ChatGPT**: only what is still empty and required.

## The JSON on romva.space (one per Profile)

```json
{
  "schema": 1,
  "personal": { "city": "San Mateo" },
  "allSites": {
    "questions": { "workAuthorized": "Yes", "needsSponsorship": "No", "howDidYouHear": "Jobright AI", "desiredSalary": "150000" },
    "eeo": { "gender": "…" },
    "education": { "school": "…", "degree": "Bachelor's Degree" },
    "remote": { "timeZone": "Pacific Time", "contractType": "" },
    "more": { "primaryLanguage": "English" }
  },
  "qa": [
    { "id": "criminal", "question": "Have you ever been convicted of a felony or misdemeanor?", "answer": "No" },
    { "id": "driversLicense", "question": "Do you have a valid driver’s license?", "answer": "" },
    { "id": "u-3f9c1a2b07", "question": "Are you comfortable with on-call rotations?", "answer": "Yes" }
  ],
  "sites": {
    "workday": { "autoSubmit": "on", "answers": { "questions.howDidYouHear": "Indeed", "qa.wd.phoneDevice": "Mobile" } },
    "jobvite": { "autoSubmit": "dry", "answers": { "qa.driversLicense": "Yes" }, "qa": [{ "id": "u-9d2e", "question": "…", "answer": "…" }] },
    "taleo": { "autoSubmit": "off", "answers": {} }
  }
}
```

Version, who saved it and when are kept beside it (and in History). Personal
info keeps only what differs from the Profile; a site keeps only what differs
from the common answers. The job-site password and the saved answers are kept
apart, never in it.

## romva.space (backend): what is added

| Call | Who | What |
| --- | --- | --- |
| `GET /api/profiles/:id/apply-defaults` | the Profile's token, its users, admins | the JSON and its version |
| `PUT /api/profiles/:id/apply-defaults` | same | `{ baseVersion, defaults }` → the new version; **409** with the newer one when someone saved since |
| `POST /api/profiles/:id/apply-defaults/saved` | same | one saved answer, at once |
| `GET /api/profiles/:id/apply-defaults/history`, `POST …/restore/:version` | same; restore: admins | every version: who, when, what changed |
| `PUT` · `GET /api/profiles/:id/job-site-password` | the Profile's token, admins | encrypted, apart from the JSON, never logged |

Tables: `profile_apply_defaults` (profile, json, version, saved at, saved by,
the encrypted job-site password), `profile_apply_defaults_versions` (History)
and `profile_saved_answers`.

## Sync in betaR

- Token pasted: the Profile and the defaults load; a copy stays in this Chrome.
- Every 15 minutes and before each auto-apply job: a newer version is loaded.
- Save sends the version it started from; on a clash, a review of only the
  answers both bidders changed (Keep mine / Take theirs / one by one).
- romva.space unreachable: changes wait here ("not sent yet").
- First sync with no defaults on romva.space: this Chrome's 1.2.0 Answers are
  uploaded as version 1.

## Testing, so every field is exactly right

1. **Real forms, saved**: a "Save this form for testing" button keeps a real
   application page; 3 to 5 per site in `test/forms/<site>/`.
2. **Every field checked**: each saved form is filled in Chrome and every field
   is compared with the site's default form, on every change.
3. **Dry run on real jobs**: Submit off; a per-site report of each field, what
   went in, from where, and what was left.
4. **A switch per site**: Auto-submit / Dry run / Off; new or changed sites
   start in Dry run.
5. **Sync tests**: two Chromes on one Profile (save, clash, offline).
6. **Server tests**: versions, 409, history, restore, password access.

## Phases

1. romva.space: tables, calls, encrypted job-site password, history.
2. betaR Defaults page: load, edit, save, sync, clash review, move 1.2.0's Answers up.
3. Autofill reads it: the site known from the address; its own answers first.
4. Testing tools: save-this-form, per-field checks, dry-run report, per-site switch.
5. Later, if wanted: the same Defaults on romva.space's Profile page and in the Qt app.

## Choices made (2026-11-28, to confirm)

1. Answers live on romva.space, one JSON per Profile; each betaR keeps a copy.
2. Personal info changed in betaR is used on forms only; the Profile is still changed on romva.space.
3. Missing personal info: amber "Missing: fill in", counted in the menu.
4. Sites with their own form: Workday, Greenhouse, Lever, Ashby, iCIMS, SmartRecruiters, Workable, BambooHR, Jobvite, Taleo, SuccessFactors, Other sites.
5. A site's form stores only what differs from the common answers.
6. Empty answer = "Not set: ChatGPT decides"; never made up.
7. Two saves at once: version check and a review of the answers both changed.
8. Job-site password: on romva.space, encrypted, apart from the JSON, readable only with that Profile's token or by admins (every bidder signs in to the same Workday accounts).
9. Saved answers from the Autofill window: sent at once, shared with everyone on the Profile.
10. Anyone with the Profile can edit; every save kept in History; only admins restore.
11. Auto-submit: a switch per site, On only after a dry run on real forms is right.
12. A new Defaults tab in betaR's dashboard, same look; romva.space and the Qt app later.
