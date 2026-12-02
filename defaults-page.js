/**
 * betaR's dashboard — the Defaults tab: the Profile's shared answers for
 * application forms (apply/defaults.js keeps them in step with romva.space;
 * this page asks it through messages).
 *
 *   Personal info        the Profile's details, changed here for forms only (missing ones in amber)
 *   Common answers       work eligibility, EEO, education, remote work, more; the job-site password
 *   Questions & answers  the default questions and answers for every site, and the bidders' own
 *   12 job sites         each one's form in its own words: where each answer comes from, the
 *                        answers that differ there, its own questions, its Auto-submit switch,
 *                        Study (auto apply keeps the questions it meets there: "Learned", possible Q&A)
 *   Saved answers        "Save to profile" in the Autofill window, for everyone on the Profile
 *   History              every saved version
 *
 * Save sends what changed (with the version it was made on); a clash with another
 * bidder's save is reviewed here, answer by answer.
 */

import { DEFAULT_QA, FORMS, PERSONAL_FIELDS, SITES, SITE_DEFAULTS, SITE_QA, siteName } from './apply/site-forms.js';
import { GROUPS, applyPicks, builtInQa, changedKeys, commonField, newQaId, normalizeDoc, questionKey, reviewClash, valueText } from './apply/defaults-doc.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const J = (value) => JSON.stringify(value ?? null);
const text = (value) => String(value ?? '').trim();
const send = (message) => chrome.runtime.sendMessage(message).catch((error) => ({ ok: false, error: String(error?.message || error) }));
const when = (at) => (at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

const S = {
  view: null, // the background's view: the copy, the document forms get now, this computer's name
  doc: null, // the answers as edited here
  base: null, // the answers as loaded (what Save's changes are counted from)
  section: 'common',
  showJson: false,
  picks: {}, // the clash review's choices
  history: null,
  historyError: '',
  busy: '', // 'loading' | 'saving'
  error: '',
  note: '',
  noteKind: 'muted',
  passwordDraft: null,
  drafts: {}, // the "Add a question" boxes, by list ("all", a site id)
  learned: {}, // Study: by site, { rows } or { error } (romva.space's learned questions)
  showDismissed: {}, // by site
  loaded: false,
};
let root = null;

// ---------------------------------------------------------------------------- reading and writing one answer
const qaEntry = (doc, id) => doc.qa.find((entry) => entry.id === id) ?? null;
const siteQaEntry = (doc, siteId, id) => (doc.sites[siteId]?.qa ?? []).find((entry) => entry.id === id) ?? null;
const siteBuiltIn = (siteId, id) => (SITE_QA[siteId] ?? []).find((entry) => entry.id === id) ?? null;

/** A site answer's value without the site's own: the common answer, the Q&A's, or the site question's default. */
function inherited(doc, siteId, key) {
  if (key.startsWith('qa.')) {
    const id = key.slice(3);
    const builtIn = siteBuiltIn(siteId, id);
    if (builtIn) return builtIn.answer;
    return qaEntry(doc, id)?.answer ?? '';
  }
  if (SITE_DEFAULTS[siteId]?.[key] !== undefined) return SITE_DEFAULTS[siteId][key];
  const dot = key.indexOf('.');
  return doc.allSites[key.slice(0, dot)]?.[key.slice(dot + 1)] ?? '';
}

/** The field an answer is chosen with ({ options?, long? }). */
function fieldFor(target) {
  let m;
  if ((m = /^allSites\.(.+)$/.exec(target))) return commonField(m[1]) ?? {};
  if ((m = /^qa\.(.+)$/.exec(target))) return builtInQa(m[1]) ?? {};
  if ((m = /^site\.([^.]+)\.qa\.(.+)$/.exec(target))) return siteBuiltIn(m[1], m[2]) ?? builtInQa(m[2]) ?? {};
  if ((m = /^site\.([^.]+)\.(.+)$/.exec(target))) return commonField(m[2]) ?? {};
  return {};
}

/** The value a target holds in `doc` (undefined: none of its own). */
function getValue(doc, target) {
  let m;
  if ((m = /^personal\.(.+)$/.exec(target))) return doc.personal[m[1]];
  if ((m = /^allSites\.([^.]+)\.(.+)$/.exec(target))) return doc.allSites[m[1]]?.[m[2]];
  if ((m = /^qa\.(.+)$/.exec(target))) return qaEntry(doc, m[1])?.answer;
  if ((m = /^qaq\.(.+)$/.exec(target))) return qaEntry(doc, m[1])?.question;
  if ((m = /^siteqa\.([^.]+)\.(.+)$/.exec(target))) return siteQaEntry(doc, m[1], m[2])?.answer;
  if ((m = /^siteqaq\.([^.]+)\.(.+)$/.exec(target))) return siteQaEntry(doc, m[1], m[2])?.question;
  if ((m = /^site\.([^.]+)\.(.+)$/.exec(target))) return doc.sites[m[1]]?.answers[m[2]];
  return undefined;
}

/**
 * Puts `value` in a target (undefined: back to none of its own). `typing`: a box being typed
 * in keeps an emptied value (to type another); left empty, it goes back to the Profile's or
 * the common answer.
 */
function setValue(doc, target, value, typing = false) {
  let m;
  if ((m = /^personal\.(.+)$/.exec(target))) {
    const key = m[1];
    const profile = text(S.view?.profileInfo?.[key]);
    if (value === undefined || (!typing && !text(value)) || (text(value) && text(value) === profile)) delete doc.personal[key];
    else doc.personal[key] = String(value);
  } else if ((m = /^allSites\.([^.]+)\.(.+)$/.exec(target))) doc.allSites[m[1]][m[2]] = value ?? '';
  else if ((m = /^qa\.(.+)$/.exec(target))) {
    const entry = qaEntry(doc, m[1]);
    if (entry) entry.answer = value ?? '';
  } else if ((m = /^qaq\.(.+)$/.exec(target))) {
    const entry = qaEntry(doc, m[1]);
    if (entry) entry.question = value ?? '';
  } else if ((m = /^siteqa\.([^.]+)\.(.+)$/.exec(target))) {
    const entry = siteQaEntry(doc, m[1], m[2]);
    if (entry) entry.answer = value ?? '';
  } else if ((m = /^siteqaq\.([^.]+)\.(.+)$/.exec(target))) {
    const entry = siteQaEntry(doc, m[1], m[2]);
    if (entry) entry.question = value ?? '';
  } else if ((m = /^site\.([^.]+)\.(.+)$/.exec(target))) {
    const [, siteId, key] = m;
    const answers = doc.sites[siteId].answers;
    const field = fieldFor(target);
    // The same as without its own, or a box left empty: no answer of its own.
    if (value === undefined || J(value) === J(inherited(doc, siteId, key)) || (!field.options && !text(value) && !typing)) delete answers[key];
    else answers[key] = value;
  }
}

const dirtyKeys = () => (S.doc && S.base ? changedKeys(S.base, S.doc) : []);
const changed = (target) => J(getValue(S.doc, target)) !== J(getValue(S.base, target));

// ---------------------------------------------------------------------------- pieces
const chip = (label, tone) => `<span class="chip ${tone}">${esc(label)}</span>`;
const button = (label, act, arg = '', cls = 'small') => `<button class="${cls}" data-act="${act}" data-arg="${esc(arg)}">${esc(label)}</button>`;
const undo = (target) => (changed(target) ? button('Undo', 'undo', target) : '');
const card = (title, note, body, extra = '') =>
  `<section class="card dcard"${extra}><div class="dcard-head"><h2>${esc(title)}</h2>${note ? `<span class="muted">${esc(note)}</span>` : ''}</div>${body}</section>`;
const row = (label, control, side, sub = '') =>
  `<div class="drow"><div class="dlabel">${label}${sub ? `<div class="muted small">${sub}</div>` : ''}</div><div class="dval">${control}</div><div class="dside">${side}</div></div>`;

function control(target, value, field = {}, extra = {}) {
  const id = `f-${target}`;
  if (field.options) {
    const options = [...field.options];
    if (typeof value === 'string' && !options.includes(value)) options.push(value);
    return `<select id="${esc(id)}" data-set="${esc(target)}">${options
      .map((option) => `<option value="${esc(option)}"${option === value ? ' selected' : ''}>${esc(option || 'Not set: ChatGPT decides')}</option>`)
      .join('')}</select>`;
  }
  const shown = Array.isArray(value) ? value.join(', ') : value ?? '';
  if (field.long) return `<textarea id="${esc(id)}" data-set="${esc(target)}" rows="2" spellcheck="false">${esc(shown)}</textarea>`;
  return `<input type="text" id="${esc(id)}" data-set="${esc(target)}" value="${esc(shown)}" placeholder="${esc(extra.placeholder ?? '')}"${extra.missing ? ' class="missing"' : ''} spellcheck="false" autocomplete="off">`;
}

const missingPersonal = () => PERSONAL_FIELDS.filter((field) => !field.optional && !text(S.doc.personal[field.key] ?? S.view?.profileInfo?.[field.key])).length;
const modeDot = (mode) => (mode === 'on' ? 'ok' : mode === 'dry' ? 'warn' : '');
const MODE_WORDS = { on: 'Auto-submit', dry: 'Dry run', off: 'Off' };

// ---------------------------------------------------------------------------- the pages
function personalPage() {
  const info = S.view?.profileInfo;
  const rows = PERSONAL_FIELDS.map((field) => {
    const target = `personal.${field.key}`;
    const own = S.doc.personal[field.key];
    const value = own ?? info?.[field.key] ?? '';
    let side;
    if (own !== undefined) side = chip('Changed here (forms only)', 'blue') + button('Use Profile', 'unset', target);
    else if (!text(value)) side = field.optional ? chip(field.hint || 'Empty', 'gray') : chip('Missing: fill in', 'amber');
    else side = chip('Profile', 'green');
    return row(esc(field.label), control(target, value, {}, { placeholder: field.hint || (text(info?.[field.key]) ? '' : 'Not on the Profile'), missing: !text(value) && !field.optional }), side + undo(target));
  });
  const note = info ? 'Loaded from the Profile on romva.space' : 'The Profile could not be read from romva.space';
  return card('From the Profile', note, rows.join(''));
}

const GROUP_NOTES = {
  questions: 'every site asks these',
  eeo: 'voluntary; matched to each form’s own wording',
  education: 'when the Resume does not say',
  remote: 'empty = not set: ChatGPT decides from the job post',
  more: '',
};

function passwordCard() {
  const view = S.view ?? {};
  const value = S.passwordDraft ?? view.password ?? '';
  const state = view.passwordPending
    ? chip('Not sent yet', 'amber')
    : view.hasPassword
      ? chip('On romva.space, encrypted', 'green')
      : chip('Not set: sign-ins left for you', 'gray');
  const control_ = `<input type="password" id="f-password" data-pw value="${esc(value)}" autocomplete="new-password" spellcheck="false" placeholder="8+ characters, upper and lower case, a number and a symbol">`;
  const save = `<button class="small" data-act="savePassword"${S.passwordDraft === null ? ' disabled' : ''}>Save password</button>`;
  return card(
    'Job-site account',
    'Workday, iCIMS, Taleo…: one account per company site, with the Profile’s email',
    row('Password for job-site accounts', control_, state + save) +
      '<div class="muted small dnote">Saved at once, apart from the answers: on romva.space, encrypted, never in the JSON and never sent to ChatGPT. Every betaR on this Profile signs in, or makes the account, with it. Empty: a site that wants a sign-in is left for you.</div>',
  );
}

function commonPage() {
  const cards = GROUPS.map(([group, title, fields]) =>
    card(
      title,
      GROUP_NOTES[group],
      fields
        .map((field) => {
          const target = `allSites.${group}.${field.key}`;
          const value = S.doc.allSites[group][field.key];
          const side = text(value) ? chip('All sites', 'green') : chip('Not set: ChatGPT decides', 'gray');
          return row(esc(field.label), control(target, value, field), side + undo(target));
        })
        .join(''),
    ),
  );
  return cards.join('') + passwordCard();
}

function addRow(list, placeholder) {
  const draft = S.drafts[list] ?? { q: '', a: '' };
  return `<div class="drow add"><div class="dlabel"><input type="text" id="new-q-${esc(list)}" data-draft="${esc(list)}|q" value="${esc(draft.q)}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off"></div><div class="dval"><input type="text" id="new-a-${esc(list)}" data-draft="${esc(list)}|a" value="${esc(draft.a)}" placeholder="Answer (empty: ChatGPT decides)" spellcheck="false" autocomplete="off"></div><div class="dside">${button('Add', 'addQa', list)}</div></div>`;
}

function qaPage() {
  const builtIn = S.doc.qa.filter((entry) => builtInQa(entry.id));
  const theirs = S.doc.qa.filter((entry) => !builtInQa(entry.id));
  const builtInRows = builtIn
    .map((entry) => {
      const def = builtInQa(entry.id);
      const target = `qa.${entry.id}`;
      const side = text(entry.answer) ? chip('All sites', 'green') : chip('Not set: ChatGPT decides', 'gray');
      const sub = [def.when ? esc(`Used ${def.when}`) : '', def.rule ? 'found by betaR’s own rule' : 'found by its words'].filter(Boolean).join(' · ');
      return row(esc(entry.question), control(target, entry.answer, def), side + undo(target), sub);
    })
    .join('');
  const ownRows = theirs
    .map((entry) => {
      const label = control(`qaq.${entry.id}`, entry.question);
      return row(label, control(`qa.${entry.id}`, entry.answer), chip('Added by a bidder', 'blue') + button('Delete', 'removeQa', entry.id, 'small danger') + undo(`qa.${entry.id}`));
    })
    .join('');
  return (
    card('Questions and answers for every site', 'the confirmed answers first; empty = not set, ChatGPT decides', builtInRows) +
    card(
      'Added by a bidder',
      'found on a form by the same question, or one with all its words',
      `${ownRows || '<div class="muted small dnote">None yet.</div>'}${addRow('all', 'A question, as forms ask it')}`,
    )
  );
}

function appChip(info) {
  if (/^Left for you/.test(info)) return chip('Left for you', 'amber');
  if (/^Left empty/.test(info)) return chip('Left empty', 'gray');
  if (/job-site password/.test(info)) return chip('Common answers', 'green');
  if (/full name|Today/.test(info)) return chip('Profile', 'green');
  if (/Pressed by itself|Ticked/.test(info)) return chip('betaR', 'gray');
  return chip('Each application', 'blue');
}

function siteRow(site, item) {
  if (item.p) {
    const info = S.view?.profileInfo;
    const own = S.doc.personal[item.p];
    const value = own ?? info?.[item.p] ?? '';
    const field = PERSONAL_FIELDS.find((f) => f.key === item.p);
    const tag = own !== undefined ? chip('Changed here (forms only)', 'blue') : text(value) ? chip('Profile', 'green') : field?.optional ? chip('Empty', 'gray') : chip('Missing: fill in', 'amber');
    const shown = text(value) ? esc(value) : `<span class="${field?.optional ? 'muted' : 'warn'}">${field?.optional ? 'Empty' : 'Not on the Profile'}</span>`;
    return row(esc(item.label), `<div class="ro">${shown}</div>`, tag + button('Personal info', 'section', 'personal', 'link'));
  }
  if (item.c || item.q || item.s) {
    const key = item.c ? item.c : `qa.${item.q || item.s}`;
    const target = `site.${site.id}.${key}`;
    const own = S.doc.sites[site.id].answers[key];
    const value = own !== undefined ? own : inherited(S.doc, site.id, key);
    const field = fieldFor(target);
    let side;
    if (own !== undefined) side = chip(`${site.name} only`, 'purple') + button(item.s ? 'Back to default' : 'Use All sites', 'unset', target);
    else if (!text(value)) side = chip('Not set: ChatGPT decides', 'gray');
    else side = item.s || SITE_DEFAULTS[site.id]?.[key] !== undefined ? chip(`${site.name} only`, 'purple') : chip('All sites', 'green');
    return row(esc(item.label), control(target, value, field), side + undo(target), item.note ? esc(item.note) : '');
  }
  if (item.app) return row(esc(item.label), `<div class="ro muted">${esc(item.app)}</div>`, appChip(item.app));
  return row(esc(item.label), `<div class="ro muted">${esc(item.gpt)}</div>`, chip(/^Left empty/.test(item.gpt) ? 'Left empty' : 'ChatGPT decides', 'gray'));
}

function sitePage(site) {
  const groups = (FORMS[site.id] ?? []).map((group) => card(group.title, 'in the site’s own words', group.rows.map((item) => siteRow(site, item)).join(''))).join('');
  const own = (S.doc.sites[site.id].qa ?? [])
    .map((entry) =>
      row(
        control(`siteqaq.${site.id}.${entry.id}`, entry.question),
        control(`siteqa.${site.id}.${entry.id}`, entry.answer),
        chip(`${site.name} only`, 'purple') + button('Delete', 'removeSiteQa', `${site.id}|${entry.id}`, 'small danger') + undo(`siteqa.${site.id}.${entry.id}`),
      ),
    )
    .join('');
  return (
    groups +
    card(
      `Questions only on ${site.name}`,
      'asked on this site’s forms; first before every other answer',
      `${own || '<div class="muted small dnote">None added yet.</div>'}${addRow(site.id, `A question ${site.name} asks`)}`,
    ) +
    learnedCard(site)
  );
}

/** Study's learned questions for a site, from romva.space (again each time the site's page opens). */
async function loadLearned(siteId) {
  if (S.learned[siteId]?.loading) return;
  S.learned[siteId] = { loading: true, rows: S.learned[siteId]?.rows ?? null };
  const answer = await send({ type: 'defaults-learned', site: siteId });
  S.learned[siteId] = answer?.ok ? { rows: answer.rows } : { error: answer?.error || 'Could not load them.' };
  render();
}

function learnedCard(site) {
  const study = S.doc.sites[site.id].study === true;
  const state = S.learned[site.id];
  if (!state || (state.loading && !state.rows)) {
    if (!state) void loadLearned(site.id);
    return card(`Learned on ${site.name}`, 'Study', '<div class="muted small dnote">Loading…</div>');
  }
  if (state.error) return card(`Learned on ${site.name}`, 'Study', `<div class="warn small dnote">${esc(state.error)}</div>`);
  const all = state.rows ?? [];
  const dismissedCount = all.filter((item) => item.dismissed).length;
  // Step by step (1, 2, 3…; not known last), newest first within a step (betaR 2.6.0).
  const visible = all.filter((item) => S.showDismissed[site.id] || !item.dismissed).sort((a, b) => (a.step || 99) - (b.step || 99));
  const inQa = new Set([...(S.doc.sites[site.id].qa ?? []), ...S.doc.qa].map((entry) => questionKey(entry.question)));
  const stepName = (item) => (item.step ? `Step ${item.step}${item.stepTitle ? ` · ${item.stepTitle}` : ''}` : 'Step not known');
  const rows = visible
    .map((item, index) => {
      const header = index === 0 || (visible[index - 1].step || 0) !== (item.step || 0) ? `<div class="small strong dnote">${esc(stepName(item))}</div>` : '';
      const answer = item.lastAnswer === null || item.lastAnswer === '' ? '' : valueText(item.lastAnswer);
      const choices = item.options.length ? `${item.options.slice(0, 4).join(' / ')}${item.options.length > 4 ? ` … (${item.options.length})` : ''}` : item.element;
      const meta = [item.required ? 'required' : '', choices, `met ${item.seenCount}×`, item.lastJob, when(item.lastSeenAt)].filter(Boolean).join(' · ');
      const side =
        (inQa.has(questionKey(item.question)) ? chip('In the Q&A', 'purple') : button('Add to Q&A', 'adoptLearned', `${site.id}|${item.id}`)) +
        button(item.dismissed ? 'Restore' : 'Dismiss', 'dismissLearned', `${site.id}|${item.id}`);
      const value = `<div class="ro">${answer ? `<span class="strong">${esc(answer)}</span> ` : ''}${chip(answer ? item.lastSource || 'betaR' : 'Left empty', 'gray')}</div>`;
      return header + row(`${esc(item.question)}${item.dismissed ? ' <span class="muted">(dismissed)</span>' : ''}`, value, side, esc(meta));
    })
    .join('');
  const note = study
    ? 'Study is on (unless you switch it off): every question betaR meets on this site’s forms is kept here, step by step, with the answer it gave. Add one to the Q&A to set its answer.'
    : all.length
      ? 'Study is off for this site: what it learned before stays here.'
      : `Study is off: press “Enable study” above (then Save) to collect ${site.name}’s questions.`;
  const more = dismissedCount ? `<div class="dnote">${button(S.showDismissed[site.id] ? 'Hide dismissed' : `Show dismissed (${dismissedCount})`, 'toggleDismissed', site.id, 'link')}</div>` : '';
  return card(
    `Learned on ${site.name}${all.length ? ` (${all.length - dismissedCount})` : ''}`,
    note,
    `${rows || `<div class="muted small dnote">${study ? 'Nothing yet: the next application on this site adds its questions.' : 'Nothing learned yet.'}</div>`}${more}`,
  );
}

function savedPage() {
  const saved = S.view?.saved ?? [];
  const rows = saved
    .map((item) =>
      row(
        esc(item.question),
        `<div class="ro strong">${esc(valueText(item.answer))}</div>`,
        button('Delete', 'deleteSaved', item.id, 'small danger'),
        esc([item.site ? siteName(item.site) : 'any site', item.savedBy, when(item.at)].filter(Boolean).join(' · ')),
      ),
    )
    .join('');
  return card(
    'Answers saved from the Autofill window',
    'the same question is filled at once next time, on every computer with this Profile',
    rows || '<div class="muted small dnote">None yet. In the Autofill window, “Save to profile” next to an answer keeps it here for everyone on this Profile (sent to romva.space at once, without Save).</div>',
  );
}

function historyPage() {
  if (S.history === null) {
    void loadHistory();
    return card('Every saved version', '', '<div class="muted small dnote">Loading…</div>');
  }
  const rows = S.history
    .map((item) =>
      row(
        `<b>v${esc(item.version)}</b> ${esc(item.summary || 'Answers changed')}`,
        `<div class="ro muted">${esc([item.savedBy, when(item.savedAt)].filter(Boolean).join(' · '))}</div>`,
        item.version === S.view?.version ? chip('Current', 'green') : '',
      ),
    )
    .join('');
  const body = S.historyError
    ? `<div class="err small dnote">${esc(S.historyError)}</div>`
    : rows || '<div class="muted small dnote">Nothing saved on romva.space yet.</div>';
  return card(
    'Every saved version',
    'kept on romva.space, with who saved it and what changed',
    `${body}<div class="muted small dnote">An admin can put an older version back on romva.space (as a new version); a Profile token cannot.</div>`,
  );
}

// ---------------------------------------------------------------------------- the menu, the sync bar, the clash review
function menu() {
  const missing = missingPersonal();
  const item = (id, label, dot, badge = '') =>
    `<button class="${S.section === id ? 'on' : ''}" data-act="section" data-arg="${esc(id)}"><span class="dot ${dot}"></span><span>${esc(label)}</span><span class="badge">${esc(badge)}</span></button>`;
  return `<aside class="card dmenu" aria-label="Default forms">
    <h4>From the Profile</h4>${item('personal', 'Personal info', missing ? 'warn' : 'ok', missing ? `${missing} missing` : '')}
    <h4>All sites</h4>${item('common', 'Common answers', 'ok')}${item('qa', 'Questions & answers', 'ok', String(S.doc.qa.length))}
    <h4>Job sites</h4>${SITES.map((site) => {
      const { autoSubmit: mode, study } = S.doc.sites[site.id];
      return item(site.id, site.name, modeDot(mode), [mode === 'on' ? '' : MODE_WORDS[mode].toLowerCase(), study ? 'study' : ''].filter(Boolean).join(' · '));
    }).join('')}
    <h4>Shared</h4>${item('saved', 'Saved answers', 'busy', String(S.view?.saved?.length ?? 0))}${item('history', 'History', 'busy', S.view?.version ? `v${S.view.version}` : '')}
    <div class="legend muted"><span><span class="dot ok"></span> Auto-submit</span><span><span class="dot warn"></span> Dry run: filled, left for you</span><span><span class="dot"></span> Off: left for you</span></div>
  </aside>`;
}

function currentClash() {
  const view = S.view;
  return reviewClash(view.pending?.base ?? normalizeDoc({}), view.pending?.doc ?? view.working, view.conflict.doc);
}

function review() {
  const clash = currentClash();
  const conflict = S.view.conflict;
  const rows = clash.both
    .map((item) => {
      const pick = S.picks[item.key] ?? 'mine';
      return `<div>${esc(item.label)}</div><div>${button(valueText(item.mine), 'pick', `${item.key}|mine`, `small pick${pick === 'mine' ? ' on' : ''}`)}</div><div>${button(valueText(item.theirs), 'pick', `${item.key}|theirs`, `small pick${pick === 'theirs' ? ' on' : ''}`)}</div>`;
    })
    .join('');
  return `<div class="review-box">
    <div class="review"><div class="muted small">Answer</div><div class="muted small">Yours (this computer)</div><div class="muted small">${esc(conflict.here ? 'Loaded meanwhile' : `On romva.space (v${conflict.version}${conflict.savedBy ? ` · ${conflict.savedBy}` : ''})`)}</div>${rows}</div>
    <div class="dactions">${button('Save my choices', 'resolve', 'picked', 'primary')}${button('Keep mine and save', 'resolve', 'mine')}${button('Take theirs and save', 'resolve', 'theirs')}${button('Drop my changes', 'drop', '', 'danger')}<span class="muted small">Answers only one of you changed are kept either way.</span></div>
  </div>`;
}

function syncBar() {
  const view = S.view ?? {};
  const dirty = dirtyKeys().length;
  let dot = 'ok';
  let title;
  let detail = '';
  if (view.conflict) {
    dot = 'err';
    title = view.conflict.here ? 'These answers changed while you edited them' : `Saved meanwhile on romva.space: version ${view.conflict.version}${view.conflict.savedBy ? ` by ${view.conflict.savedBy}` : ''}`;
    detail = `${currentClash().both.length} answer(s) were changed both here and there. Nothing is lost: choose, then save.`;
  } else if (S.busy === 'saving') {
    dot = 'busy';
    title = 'Saving to romva.space…';
  } else if (dirty) {
    dot = 'warn';
    title = `${dirty} change(s) not saved yet`;
    detail = 'Only this page has them until you save.';
  } else if (view.serverMissing) {
    dot = 'warn';
    title = 'Kept in this Chrome only';
    detail = 'romva.space does not have shared answers yet (it needs its update). These answers are used here and go up to romva.space once it has them.';
  } else if (view.pending) {
    dot = 'warn';
    title = 'Saved here, not sent yet';
    detail = `${view.error ? `romva.space: ${view.error} ` : ''}Used on this computer meanwhile; sent when romva.space answers.`;
  } else if (view.error && !view.loadedAt) {
    dot = 'err';
    title = 'Could not load the answers from romva.space';
    detail = `${view.error} The confirmed answers are used meanwhile.`;
  } else if (view.version) {
    title = `Saved on romva.space · version ${view.version}`;
    detail = `${when(view.savedAt)}${view.savedBy ? ` by ${view.savedBy}` : ''}. Every betaR on this Profile gets this version.${view.error ? ` (The last check failed: ${view.error})` : ''}`;
  } else {
    dot = S.busy === 'loading' ? 'busy' : 'warn';
    title = S.busy === 'loading' ? 'Loading the answers from romva.space…' : 'Nothing on romva.space yet';
  }
  const save = `<button class="primary" data-act="save"${!dirty || S.busy || view.conflict ? ' disabled' : ''}>${dirty ? `Save ${dirty} change(s) to romva.space` : 'Saved'}</button>`;
  const buttons = [
    button(S.showJson ? 'Hide JSON' : 'Show JSON', 'json', '', ''),
    button('Load again', 'reload', '', ''),
    dirty ? button('Undo all', 'undoAll', '', '') : '',
    view.pending && !view.conflict && !dirty ? button('Send now', 'retry', '', '') : '',
    save,
  ].join('');
  const note = S.note ? `<div class="${S.noteKind} small">${esc(S.note)}</div>` : '';
  return `<section class="card dsync">
    <div class="dsync-row"><span class="dot big ${dot}"></span><div class="dsync-text"><div class="strong">${esc(title)}</div>${detail ? `<div class="muted small">${esc(detail)}</div>` : ''}${note}</div><div class="dactions">${buttons}</div></div>
    ${view.conflict ? review() : ''}
  </section>`;
}

function header() {
  const section = S.section;
  const site = SITES.find((item) => item.id === section);
  let title;
  let note;
  let extra = '';
  if (section === 'personal') {
    title = 'Personal info';
    note = 'From the Profile on romva.space. A change here is used on application forms only; the Profile itself is changed on romva.space → Profiles.';
  } else if (section === 'common') {
    title = 'Common answers';
    note = 'Every job site uses these unless its own form says otherwise. Empty = not set: ChatGPT decides from the job post and the Resume.';
  } else if (section === 'qa') {
    title = 'Questions & answers';
    note = 'Default answers for questions that come up on every site. A site’s page can give one a different answer there.';
  } else if (site) {
    const mode = S.doc.sites[site.id].autoSubmit;
    title = `${site.name}: default form`;
    note = site.note;
    const study = S.doc.sites[site.id].study === true;
    extra = `<div class="switch" role="group" aria-label="Auto-submit on ${esc(site.name)}">${['on', 'dry', 'off']
      .map((value) => `<button class="${mode === value ? `on ${value}` : ''}" data-act="mode" data-arg="${esc(site.id)}|${value}" aria-pressed="${mode === value}">${MODE_WORDS[value]}</button>`)
      .join('')}</div><button class="${study ? 'study-on' : ''}" data-act="study" data-arg="${esc(site.id)}" aria-pressed="${study}" title="Study: auto apply keeps the questions it meets on this site's forms, as possible Q&A">${study ? 'Disable study' : 'Enable study'}</button>`;
    const words = {
      on: 'Auto apply fills each page and submits by itself.',
      dry: 'Auto apply fills each page, then leaves the application for you at the final Submit, with a report of what went in each field (Needs you). Switch to Auto-submit once its dry runs are right.',
      off: 'Auto apply leaves these applications for you without filling them.',
    }[mode];
    note = `${site.note}. ${words}${study ? ' Study is on: its forms’ questions are kept below (Learned).' : ''}`;
  } else if (section === 'saved') {
    title = 'Saved answers';
    note = 'Shared by every bidder on this Profile.';
  } else {
    title = 'History';
    note = 'Every save is a new version on romva.space.';
  }
  const legend = [
    ['Profile', 'green'],
    ['All sites', 'green'],
    ['This site only', 'purple'],
    ['Each application', 'blue'],
    ['ChatGPT decides', 'gray'],
    ['Missing', 'amber'],
  ]
    .map(([label, tone]) => chip(label, tone))
    .join('');
  return `<section class="card dcard"><div class="dhead"><div class="dhead-text"><h1>${esc(title)}</h1><div class="muted small">${esc(note)}</div></div>${extra}</div><div class="dlegend muted small"><span>Where each answer comes from:</span>${legend}</div></section>`;
}

function body() {
  const site = SITES.find((item) => item.id === S.section);
  if (S.section === 'personal') return personalPage();
  if (S.section === 'common') return commonPage();
  if (S.section === 'qa') return qaPage();
  if (site) return sitePage(site);
  if (S.section === 'saved') return savedPage();
  return historyPage();
}

function page() {
  if (!S.doc) {
    if (S.error) return `<section class="card"><div class="strong">The Defaults need the Romva token</div><div class="muted small">${esc(S.error)}</div></section>`;
    return '<section class="card"><div class="muted">Loading the answers…</div></section>';
  }
  const json = S.showJson
    ? card(
        'What Save sends to romva.space',
        'PUT /api/profiles/:id/apply-defaults · the job-site password and saved answers are kept apart',
        `<pre class="json">${esc(JSON.stringify(S.doc, null, 2))}</pre>`,
      )
    : '';
  return `${syncBar()}${json}<div class="dlayout">${menu()}<div class="dcontent">${header()}${body()}</div></div>`;
}

// ---------------------------------------------------------------------------- render, load, save
let frame = 0;
/** True while the page is drawn again (the box being typed in is replaced: not "left"). */
let redrawing = false;
function render() {
  if (!root) return;
  cancelAnimationFrame(frame);
  frame = 0;
  const active = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null;
  const focus = active ? { id: active.id, act: active.dataset?.act, arg: active.dataset?.arg ?? '', start: active.selectionStart, end: active.selectionEnd } : null;
  redrawing = true;
  try {
    root.innerHTML = page();
  } finally {
    redrawing = false;
  }
  if (focus) {
    // The same box or button again (a button by what it does).
    const node = focus.id
      ? document.getElementById(focus.id)
      : focus.act
        ? [...root.querySelectorAll('[data-act]')].find((item) => item.dataset.act === focus.act && (item.dataset.arg ?? '') === focus.arg)
        : null;
    if (node) {
      node.focus();
      try {
        if (focus.start != null) node.setSelectionRange(focus.start, focus.end);
      } catch {
        // not a text box
      }
    }
  }
}
const renderSoon = () => {
  if (!frame) frame = requestAnimationFrame(render);
};

/** The background's view; edits made here are kept (unless `reset`), even one being typed (an emptied box). */
function takeView(view, reset = false) {
  const dirty = !reset && Boolean(S.doc && S.base) && J(S.doc) !== J(S.base);
  S.view = view;
  if (!dirty || view.conflict) {
    S.doc = normalizeDoc(view.working);
    S.base = normalizeDoc(view.working);
  }
}

async function loadView(force = false) {
  S.busy = 'loading';
  render();
  const answer = await send({ type: 'defaults-view', force });
  S.busy = '';
  if (!answer?.ok) {
    S.error = answer?.error || 'betaR did not answer.';
    render();
    return;
  }
  S.error = '';
  takeView(answer.view);
  S.history = null;
  render();
}

async function loadHistory() {
  if (loadHistory.busy) return;
  loadHistory.busy = true;
  const answer = await send({ type: 'defaults-history' });
  loadHistory.busy = false;
  S.history = answer?.ok ? answer.rows : [];
  S.historyError = answer?.ok ? '' : answer?.error || 'Could not load the History.';
  render();
}

function said(note, kind = 'muted') {
  S.note = note;
  S.noteKind = kind;
}

/** What a save did, in words. */
function outcome(view) {
  if (view.conflict) return said('Someone saved these answers meanwhile: choose below, then save.', 'warn');
  if (view.serverMissing) return said('Saved in this Chrome: romva.space does not have shared answers yet.', 'warn');
  if (view.pending) return said(`Saved here; sent to romva.space when it answers${view.error ? ` (${view.error})` : ''}.`, 'warn');
  return said(`Saved on romva.space: version ${view.version}. Every betaR on this Profile gets it.`, 'ok');
}

async function save() {
  if (!dirtyKeys().length || S.busy) return;
  S.busy = 'saving';
  said('');
  render();
  const answer = await send({ type: 'defaults-save', doc: S.doc, base: S.base });
  S.busy = '';
  if (!answer?.ok) {
    said(`Could not save: ${answer?.error || 'betaR did not answer.'}`, 'err');
    render();
    return;
  }
  takeView(answer.view, true);
  S.picks = {};
  S.history = null;
  outcome(answer.view);
  render();
}

async function resolve(choice) {
  if (!S.view?.conflict) return;
  const clash = currentClash();
  const doc = applyPicks(clash, choice === 'picked' ? S.picks : choice);
  S.busy = 'saving';
  render();
  const answer = await send({ type: 'defaults-resolve', doc });
  S.busy = '';
  if (!answer?.ok) {
    said(`Could not save: ${answer?.error || 'betaR did not answer.'}`, 'err');
    render();
    return;
  }
  takeView(answer.view, true);
  S.picks = {};
  S.history = null;
  outcome(answer.view);
  render();
}

// ---------------------------------------------------------------------------- what the page does
const ACTIONS = {
  section: (arg) => {
    S.section = arg;
    if (arg === 'history') S.history = null;
    // A site's learned questions, loaded again each time its page opens.
    if (SITES.some((site) => site.id === arg) && !S.learned[arg]?.loading) delete S.learned[arg];
    render();
    root.querySelector('.dcontent')?.scrollIntoView({ block: 'nearest' });
  },
  mode: (arg) => {
    const [siteId, value] = arg.split('|');
    S.doc.sites[siteId].autoSubmit = value;
    render();
  },
  study: (siteId) => {
    S.doc.sites[siteId].study = S.doc.sites[siteId].study !== true;
    render();
  },
  adoptLearned: (arg) => {
    const [siteId, id] = arg.split('|');
    const item = S.learned[siteId]?.rows?.find((row_) => row_.id === id);
    if (!item) return;
    const answer = item.lastAnswer === null ? '' : item.lastAnswer;
    (S.doc.sites[siteId].qa ??= []).push({ id: newQaId(), question: item.question, answer });
    said(`Added to ${SITES.find((site) => site.id === siteId)?.name ?? 'the site'}’s questions: check the answer, then Save.`);
    render();
  },
  dismissLearned: async (arg) => {
    const [siteId, id] = arg.split('|');
    const item = S.learned[siteId]?.rows?.find((row_) => row_.id === id);
    if (!item) return;
    const answer = await send({ type: 'defaults-learned-dismiss', id, dismissed: !item.dismissed });
    if (answer?.ok && answer.row) S.learned[siteId].rows = S.learned[siteId].rows.map((row_) => (row_.id === id ? answer.row : row_));
    else said(`Could not change it: ${answer?.error || 'betaR did not answer.'}`, 'err');
    render();
  },
  toggleDismissed: (siteId) => {
    S.showDismissed[siteId] = !S.showDismissed[siteId];
    render();
  },
  unset: (arg) => {
    setValue(S.doc, arg, undefined);
    render();
  },
  undo: (arg) => {
    const before = getValue(S.base, arg);
    setValue(S.doc, arg, before === undefined ? undefined : structuredClone(before));
    render();
  },
  undoAll: () => {
    S.doc = structuredClone(S.base);
    render();
  },
  json: () => {
    S.showJson = !S.showJson;
    render();
  },
  reload: () => void loadView(true),
  save: () => void save(),
  retry: async () => {
    const answer = await send({ type: 'defaults-retry' });
    if (answer?.ok) {
      takeView(answer.view);
      outcome(answer.view);
    }
    render();
  },
  savePassword: async () => {
    const answer = await send({ type: 'defaults-password', password: S.passwordDraft ?? '' });
    if (answer?.ok) {
      S.passwordDraft = null;
      takeView(answer.view);
      said(answer.view.passwordPending ? 'The password is kept here and sent when romva.space answers.' : 'The job-site password is saved on romva.space.', answer.view.passwordPending ? 'warn' : 'ok');
    } else said(`Could not save the password: ${answer?.error || 'betaR did not answer.'}`, 'err');
    render();
  },
  deleteSaved: async (arg) => {
    const item = S.view?.saved?.find((row_) => row_.id === arg);
    if (!item || !window.confirm(`Delete the saved answer to “${item.question}” for everyone on this Profile?`)) return;
    const answer = await send({ type: 'defaults-saved-delete', id: arg });
    if (answer?.ok) takeView(answer.view);
    else said(`Could not delete it: ${answer?.error || 'betaR did not answer.'}`, 'err');
    render();
  },
  addQa: (list) => {
    const draft = S.drafts[list] ?? { q: '', a: '' };
    const question = text(draft.q);
    if (!question) {
      document.getElementById(`new-q-${list}`)?.focus();
      return;
    }
    const entry = { id: newQaId(), question, answer: text(draft.a) };
    if (list === 'all') S.doc.qa.push(entry);
    else (S.doc.sites[list].qa ??= []).push(entry);
    S.drafts[list] = { q: '', a: '' };
    render();
  },
  removeQa: (id) => {
    S.doc.qa = S.doc.qa.filter((entry) => entry.id !== id);
    for (const site of Object.values(S.doc.sites)) delete site.answers[`qa.${id}`];
    render();
  },
  removeSiteQa: (arg) => {
    const [siteId, id] = arg.split('|');
    S.doc.sites[siteId].qa = (S.doc.sites[siteId].qa ?? []).filter((entry) => entry.id !== id);
    delete S.doc.sites[siteId].answers[`qa.${id}`];
    render();
  },
  pick: (arg) => {
    const [key, side] = arg.split('|');
    S.picks[key] = side;
    render();
  },
  resolve: (arg) => void resolve(arg),
  drop: async () => {
    if (!window.confirm('Drop the changes made on this computer and keep the answers on romva.space?')) return;
    const answer = await send({ type: 'defaults-resolve', drop: true });
    if (answer?.ok) {
      takeView(answer.view, true);
      said('Your changes were dropped: these are the answers on romva.space.');
    }
    render();
  },
};

function onClick(event) {
  const node = event.target.closest('[data-act]');
  if (!node || node.disabled || !root.contains(node)) return;
  const act = ACTIONS[node.dataset.act];
  if (act) act(node.dataset.arg ?? '');
}

function onEdit(event) {
  const node = event.target;
  // The box being typed in, replaced by a redraw (Chrome sends it a "change" then): not an edit.
  if (redrawing) return;
  if (node.dataset.set) {
    // A box is drawn again as it is typed in (the next frame, focus kept); a list at once.
    const text_ = node.tagName !== 'SELECT';
    setValue(S.doc, node.dataset.set, node.value, text_ && event.type === 'input');
    if (text_) renderSoon();
    else render();
  } else if ('pw' in node.dataset) {
    S.passwordDraft = node.value;
    renderSoon();
  } else if (node.dataset.draft) {
    const [list, part] = node.dataset.draft.split('|');
    S.drafts[list] = { ...(S.drafts[list] ?? { q: '', a: '' }), [part]: node.value };
  }
}

/**
 * A box left: an emptied one goes back to the Profile's or the common answer. ("change"
 * does not come for a box drawn again while it was typed in.)
 */
function onLeave(event) {
  const node = event.target;
  if (redrawing || !node?.dataset?.set || node.tagName === 'SELECT') return;
  setValue(S.doc, node.dataset.set, node.value, false);
  renderSoon();
}

function onKey(event) {
  if (event.key !== 'Enter' || !event.target.dataset?.draft) return;
  event.preventDefault();
  ACTIONS.addQa(event.target.dataset.draft.split('|')[0]);
}

/** Puts the Defaults tab in `element` (once). */
export function mountDefaults(element) {
  root = element;
  root.addEventListener('click', onClick);
  root.addEventListener('input', onEdit);
  root.addEventListener('change', onEdit);
  root.addEventListener('focusout', onLeave);
  root.addEventListener('keydown', onKey);
  chrome.storage.onChanged.addListener((changes, area) => {
    // A newer version loaded in the background, a saved answer added from a form…
    if (area === 'local' && changes.sharedDefaults && S.loaded && S.busy === '') {
      void send({ type: 'defaults-view' }).then((answer) => {
        if (!answer?.ok) return;
        takeView(answer.view);
        render();
      });
    }
  });
}

/** The tab was opened: loaded from romva.space the first time, else shown as it is. */
export async function showDefaults() {
  if (!root) return;
  if (!S.loaded) {
    S.loaded = true;
    await loadView(true);
    return;
  }
  render();
}

/** The token changed (Settings): loaded again. */
export async function tokenChanged() {
  S.view = null;
  S.doc = null;
  S.base = null;
  S.history = null;
  if (S.loaded) await loadView(true);
}

export { DEFAULT_QA };
