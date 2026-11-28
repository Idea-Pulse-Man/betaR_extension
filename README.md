# betaR (Chrome extension)

romva.space's two jobs in one extension, like Romva Apply (altv):

- **Resume**: this computer's Resume maker, the same as altv's. It makes
  Resumes and cover letters with the AI sites signed in in this Chrome
  (ChatGPT, Claude, DeepSeek, Gemini), from romva.space's make engine.
- **Auto apply**: the main part. It applies to your Ready applications one
  after another, **by itself**: opens each job, fills its form and submits it.
  The form is filled by **JobMach's Autofill** (the "apply part" of JobMach),
  with your Profile, the application's Resume and cover letter from romva.space,
  and ChatGPT for the questions only you could answer.

## Install

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this `betaR` folder.
3. Click the betaR icon → **Open dashboard**. Under **Settings**, paste the
   **Romva token** for your Profile (the Super Admin makes it on romva.space →
   Tokens). No romva.space sign-in is needed.
4. Sign in to **chatgpt.com** in this Chrome (the popup's *Sign in to
   ChatGPT*). ChatGPT answers the form questions the Profile cannot.
5. Use betaR **or** altv in one Chrome, not both: both answer romva.space's
   Apply button, so each job would open twice. Turn altv off
   (`chrome://extensions`) while you use betaR.

The key **Alt+B** fills the form on the tab you are in. If it says *not set*,
set it at `chrome://extensions/shortcuts` → betaR.

## Auto apply

On the dashboard's **Auto apply** card, press **Start**.

- betaR takes the **Ready** applications on romva.space (Drafts of the last 14
  days with a job link, their Resume and their cover letter made), oldest
  first, one at a time.
- Each job opens in a **window of its own**. Keep that window open and not
  minimized (you can work in another window): Chrome slows down pages it
  thinks nobody can see.
- On each page of the form:
  1. JobMach's Autofill fills what the **Profile** knows (name, email, phone,
     links, address), the **Answers** (work authorization, sponsorship, EEO,
     education…), the agreement tick boxes, and attaches the **Resume** and
     **cover letter** PDFs from romva.space.
  2. Required questions still empty go to **ChatGPT** (a small window opens
     and closes by itself) with the job post, the Resume and the Profile.
  3. betaR presses **Next** or **Submit**.
- A job post with no form yet: betaR presses its **Apply** button first
  (Workday: **Apply Manually**). A form that opens in a new tab is followed
  there; a company page that shows the form in a frame from the job site
  (iCIMS, an embedded Greenhouse…) gets the form opened in the tab itself.
- When the site says the application was sent ("Thank you for applying"…),
  it becomes **Applied** on romva.space (only from Draft) and the tab closes.
- Then the next one, after the pause you set.

### Job sites

| Site | What auto apply does |
| --- | --- |
| **Greenhouse**, **Lever**, **Ashby**, **Workable**, **BambooHR**, **Breezy**, **JazzHR**, **SmartRecruiters**, **Recruitee**, **Rippling**… (no account) | fills the form (Apply / "I'm interested" first when the page has none yet) and submits |
| **Workday** (and iCIMS, Taleo, SuccessFactors… that want an account) | Apply → Apply Manually → signs in, or creates the account, with the Profile's email and the **job-site password** (dashboard → Answers); then each step (Save and Continue) and Submit. A sign-in that asks for the email first and the password on the next page (iCIMS) too. Without a password: left for you |
| remote job boards (**We Work Remotely**, **Remote OK**, **Remotive**, **Himalayas**) and job search sites (**Jobright**, **HiringCafe**) | presses the board's Apply button and follows it to the company's form, then as above |
| a site that **emails a code or a link** (Greenhouse's security code, a new account's email check) | left for you: enter or open it, then submit |
| **LinkedIn**, **Indeed**, Dice, ZipRecruiter, Glassdoor, Wellfound… | never by auto apply (they block accounts that apply by bot): left for you |
| talent platforms (**Toptal**, **Turing**, Arc, Andela, Crossover, Upwork…) | not a form per job (one profile, tests and interviews): left for you |

Each company's Workday is its own account. A site that says the account
exists already is signed in to instead. A site that says the password is
wrong is not tried again (a site may lock the account): it is left for you
with the site's message. Most sites want a password with 8+
characters, upper and lower case, a number and a symbol.

### Needs you

A job betaR cannot finish is **left open for you** and listed under **Needs
you** (dashboard and popup; the icon shows how many), and auto apply goes on
with the next one:

| Why | What to do |
| --- | --- |
| the site wants a **sign-in** or a new account (no job-site password set), or the sign-in failed | sign in on that tab, go to the form, press **Alt+B** |
| the site **emailed a code or a link** | enter or open it, then submit |
| **LinkedIn / Indeed**'s own apply | apply there yourself |
| a **captcha** | solve it, then submit |
| a **required question** nobody could answer | answer it, then submit |
| the site **did not take the form** (it shows an error) | fix the field it names, then submit |
| no **Submit** / **Next** button found, or too many pages | submit it yourself |
| it took longer than the time you set | look at the tab |

Alt+B on such a tab fills it again, page by page, and leaves Submit to you.
When you submit and the site says it was sent, it becomes Applied on
romva.space. **Forget** takes it off the list (the tab stays open).

### Options (dashboard)

- **Submit by itself** (on): off = each form is filled and left for you to
  check and submit, and the next one starts.
- **Applications per run** (25): auto apply stops after this many.
- **Pause between jobs** (20 s).
- **Leave a job for you after** (12 min).

## romva.space's Apply button, and Alt+B

- **Apply** on romva.space (or the romva hub app's Apply) opens the job in a
  new tab, and each page of its form is filled the same way. **You submit.**
- **Alt+B** (or the popup's **Fill this tab**) fills the form on the tab you
  are in. The Autofill finds the job by the tab (opened by betaR), by the
  page's job link, or by its title and company; otherwise its window lets you
  pick the job.
- The Autofill window on the page (from JobMach) shows every question, where
  each answer came from (Profile, ChatGPT, …), and has **Ask ChatGPT** for
  ticked questions and **Mark as Applied**.

## Answers (dashboard)

What the form gets for **work authorization, sponsorship, citizenship,
clearance, relocation, salary, notice period, "how did you hear", background
check, drug screen, previous employment, non-compete, age**, the **voluntary
EEO** questions (gender, race and Asian group, Hispanic or Latino,
transgender, sexual orientation, veteran, disability), **education** (school,
degree, field, years, GPA), links that overrule the Profile's, **remote
work** (time zone, working from where you live, hours, overlap with a US
team's day, home office and internet, open to contract, employment type,
hourly rate), **more** (age range, communities, name suffix, primary
language), and the **password for job-site accounts** (Workday…; kept only in
this Chrome, never sent to romva.space or ChatGPT; empty = sign-ins are left
for you). A remote answer left empty is *not set*: ChatGPT answers it from the
job post and the Resume, as altv does for its "not set yet" questions.

Also answered the way altv's confirmed answers say (`autofill/betar-rules.js`,
on top of JobMach's own rules): start date (tomorrow, or the next Monday from
Thursday to Sunday), referred by an employee No (a referrer's name never
typed; **N/A** where required), knows someone at the company No, "if no, type
N/A", needs authorization / a visa No, source of right to work Citizen,
country of citizenship United States, sanctioned countries No, the legal
availability comment, Top Secret / TS/SCI No (willing to obtain Yes), current
job title, a Work Experience location (city, state, USA), "do you have a
bachelor's degree" Yes, GPA (also a list of ranges, and "at least 3.0"),
student No, text messages Yes, felony No, under 18 No, desired salary = the
middle of the job post's range, a cover letter box = this application's
cover letter; newsletter / marketing / job-alert boxes are never ticked.

They start from the answers confirmed in `altv/ANSWERS.md` (see
`apply/answers.js`). They are kept **per Profile** in this Chrome: check them
when you use another Profile's token. *Save to profile* in
the Autofill window adds a question and its answer here, so the same question
is answered at once next time.

## Resume

The **Resume** card is altv's: what the maker is doing, which AI sites are
signed in, Order, Start from No., Method (one step or two), each line's AI and
its settings, Start / Stop (saved on romva.space for this computer), and its
log. See altv's README.

## Files

| File | |
| --- | --- |
| `manifest.json` | Manifest V3; Alt+B (`fill-form`) |
| `background.js` | wires the parts: messages, the key, alarms |
| `maker.js`, `ai-ask.js` | the Resume maker (from altv) |
| `site-bridge.js` | runs on romva.space: the Apply button and the Start window (from altv) |
| `chatgpt.js` | runs in the ChatGPT window: asks, reads the answer (from altv) |
| `apply/runner.js` | the job tabs and auto apply: fill, Next / Submit, sent, Needs you |
| `apply/bridge.js` | the Autofill's `/api/*`, answered from romva.space (applications, Profile, PDFs, Applied) |
| `apply/ai-answers.js` | ChatGPT's answers to the form's questions, one chat at a time |
| `apply/answers.js` | the Answers (defaults, per Profile) and the Profile in JobMach's shape |
| `apply/pins.js` | which application a tab is for |
| `apply/romva.js` | romva.space calls with the token, the Apply log |
| `autofill/*` | JobMach's Autofill (scan, fill, profile answers, confirmation, its window) |
| `autofill/betar-rules.js` | betaR's answers on top of JobMach's: altv's confirmed answers and remote-job questions |
| `autofill/page-probe.js` | what auto apply checks on a page (sent, a code by email, a sign-in or new account, a captcha, a form in a frame) and the page's buttons it presses (Apply, Apply Manually, Sign In, Create Account, Next, Submit) |
| `lib/job-link.js` | JobMach's job-link matching |
| `dashboard.html`, `dashboard.js` | the dashboard (options page) |
| `popup.html`, `popup.js` | the popup |
| `test/` | `node test/unit.mjs`; `node test/e2e.mjs` loads betaR into Chrome with a fake romva.space and applies to ten fake jobs (one- and two-page forms, two Workday-style sites with a new and an existing account, an email-first sign-in, a failing sign-in, an emailed code, a form in a frame, a remote job's questions, the Apply button) |
