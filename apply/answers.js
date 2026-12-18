/**
 * betaR — the answers Autofill gives an application form (JobMach's profile
 * answers: autofill/application-autofill-profile.js reads them).
 *
 * Since 1.3.0 they are the Profile's shared answer defaults on romva.space
 * (apply/defaults.js keeps a copy; the dashboard's Defaults tab edits them), one
 * set for every betaR on the Profile, with each job site's own answers over the
 * common ones. The fields and confirmed answers here are the common answers'
 * (altv/ANSWERS.md). Before 1.3.0 they were kept per Profile in this Chrome
 * (chrome.storage.local "answers"): that copy is read once, to be moved up.
 * The name, email, phone, links and address come from the Profile on
 * romva.space, with each application (and any change on the Personal info page).
 *
 * Used by the background (apply/bridge.js) and by the dashboard.
 */

const YES_NO = ['Yes', 'No'];
const DECLINE = 'Decline to answer';
const NOT_SET = 'Not set';

/** The Work eligibility rows (JobMach's APPLICATION_QUESTIONS, without the account password). */
export const QUESTION_FIELDS = [
  { key: 'workAuthorized', label: 'Legally authorized to work in the US?', options: YES_NO },
  { key: 'needsSponsorship', label: 'Require visa sponsorship now or in the future?', options: YES_NO },
  { key: 'usCitizen', label: 'US citizen?', options: YES_NO },
  { key: 'securityClearance', label: 'Security clearance', options: ['None', 'Public Trust', 'Secret', 'Top Secret', 'TS/SCI'] },
  { key: 'willingToRelocate', label: 'Willing to relocate?', options: YES_NO },
  { key: 'desiredSalary', label: 'Desired salary (when the job post gives none)', text: true },
  { key: 'noticePeriod', label: 'Earliest start / notice period', text: true },
  { key: 'howDidYouHear', label: 'How did you hear about us?', text: true },
  { key: 'backgroundCheck', label: 'Willing to undergo a background check?', options: YES_NO },
  { key: 'drugScreen', label: 'Willing to take a drug screen?', options: YES_NO },
  { key: 'previouslyEmployed', label: 'Previously employed by this company?', options: YES_NO },
  { key: 'nonCompete', label: 'Party to a non-compete / non-solicit agreement?', options: YES_NO },
  { key: 'over18', label: '18 or older?', options: YES_NO },
];

/** The voluntary EEO rows, in JobMach's words (the form's own wordings are matched to them). */
export const EEO_FIELDS = [
  { key: 'gender', label: 'Gender', options: ['Male', 'Female', 'Non-binary', DECLINE] },
  {
    key: 'race',
    label: 'Race / ethnicity',
    options: [
      'American Indian or Alaska Native',
      'Asian',
      'Black or African American',
      'Native Hawaiian or Other Pacific Islander',
      'White',
      'Two or more races',
      DECLINE,
    ],
  },
  { key: 'asianGroup', label: 'Asian group (when a form splits Asian)', options: [NOT_SET, 'East Asian', 'South Asian', 'Southeast Asian'] },
  { key: 'hispanicLatino', label: 'Hispanic or Latino', options: ['Yes', 'No', DECLINE] },
  { key: 'transgender', label: 'Transgender', options: ['Yes', 'No', DECLINE] },
  { key: 'sexualOrientation', label: 'Sexual orientation', options: ['Heterosexual', 'Gay', 'Lesbian', 'Bisexual', 'Asexual', 'Queer', DECLINE] },
  { key: 'veteran', label: 'Veteran status', options: ['Not a protected veteran', 'Protected veteran', DECLINE] },
  { key: 'disability', label: 'Disability status', options: ['No disability', 'Has a disability', DECLINE] },
];

export const EDUCATION_FIELDS = [
  { key: 'school', label: 'School' },
  { key: 'degree', label: 'Degree' },
  { key: 'major', label: 'Field of study' },
  { key: 'startYear', label: 'Start year' },
  { key: 'endYear', label: 'End year' },
  { key: 'gpa', label: 'GPA' },
];

/**
 * Links that overrule the Profile's (empty: the Profile's own). X / Twitter and Facebook go only
 * into a field that asks for that site (altv's rule), never anywhere else.
 */
export const LINK_FIELDS = [
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'github', label: 'GitHub' },
  { key: 'website', label: 'Portfolio / website' },
  { key: 'twitter', label: 'X / Twitter (only a field that asks for it)' },
  { key: 'facebook', label: 'Facebook (only a field that asks for it)' },
];

/**
 * Remote-job questions (autofill/betar-rules.js). The first four are altv's confirmed
 * answers; the rest start empty ("not set": ChatGPT decides from the job post), as
 * altv/ANSWERS.md lists them under "Not set yet".
 */
const OPTIONAL_YES_NO = ['', 'Yes', 'No'];
export const REMOTE_FIELDS = [
  { key: 'timeZone', label: 'Time zone' },
  { key: 'workFromHome', label: 'Can work from where you live?', options: YES_NO },
  { key: 'workHours', label: 'When can you work / shift' },
  { key: 'overlap', label: "Overlap with a US team's working day" },
  { key: 'homeOffice', label: 'Home office and reliable internet?', options: OPTIONAL_YES_NO },
  { key: 'openToContract', label: 'Open to contract (1099 / C2C)?', options: OPTIONAL_YES_NO },
  { key: 'contractType', label: 'Employment type you want (W-2, 1099, C2C)' },
  { key: 'hourlyRate', label: 'Hourly rate (USD)' },
];

/** Other confirmed answers (altv/ANSWERS.md). */
export const MORE_FIELDS = [
  { key: 'ageRange', label: 'Age range' },
  { key: 'communities', label: 'Communities you belong to (comma-separated)' },
  { key: 'suffix', label: 'Name suffix (Sr, Jr…), when a form asks' },
  { key: 'primaryLanguage', label: 'Primary language' },
];

/**
 * Job-site accounts (Workday, iCIMS, Taleo…: one account per company site). With a
 * password, auto apply signs in, or creates the account, with the Profile's email; it is
 * also typed into a password box inside an application form. Since 1.3.0 it is kept on
 * romva.space, encrypted and apart from the shared answers (every bidder on the Profile
 * signs in to the same accounts); never sent to ChatGPT (JobMach's prompt drops every
 * *password* key).
 */
export const ACCOUNT_FIELDS = [{ key: 'password', label: 'Password for job-site accounts', secret: true }];

/** The confirmed answers (altv/ANSWERS.md): where a Profile has set nothing else. */
/** The current company when neither Defaults → Personal info nor the Profile's work history has one. */
export const DEFAULT_CURRENT_COMPANY = 'Airbnb';

export const DEFAULT_ANSWERS = {
  questions: {
    workAuthorized: 'Yes',
    needsSponsorship: 'No',
    usCitizen: 'Yes',
    securityClearance: 'Secret',
    willingToRelocate: 'No',
    desiredSalary: '150000',
    noticePeriod: '2 weeks',
    howDidYouHear: 'Jobright AI',
    backgroundCheck: 'Yes',
    drugScreen: 'Yes',
    previouslyEmployed: 'No',
    nonCompete: 'No',
    over18: 'Yes',
  },
  eeo: {
    gender: 'Male',
    race: 'Asian',
    asianGroup: 'South Asian',
    hispanicLatino: 'No',
    transgender: 'No',
    sexualOrientation: 'Heterosexual',
    veteran: 'Not a protected veteran',
    disability: 'No disability',
  },
  education: {
    school: 'University of California - Berkeley',
    degree: "Bachelor's Degree",
    major: '',
    startYear: '',
    endYear: '',
    gpa: '3.8',
  },
  links: { linkedin: '', github: '', website: '', twitter: '', facebook: '' },
  remote: {
    timeZone: 'Pacific Time',
    workFromHome: 'Yes',
    workHours: "I'm flexible",
    overlap: '4 hours or more',
    homeOffice: '',
    openToContract: '',
    contractType: '',
    hourlyRate: '',
  },
  more: { ageRange: '30-39', communities: 'Parent', suffix: 'Sr', primaryLanguage: 'English' },
  /** Empty: sign-ins and new accounts are left for you. */
  account: { password: '' },
  /** "Save to profile" in the Autofill window: { question, answer } kept for the same question next time. */
  saved: [],
};

const pick = (field, value, fallback) => {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  if (!field?.options) return text;
  return field.options.find((option) => option.toLowerCase() === text.toLowerCase()) ?? fallback;
};

/** Saved answers merged over the defaults: every row has a value. */
export function normalizeAnswers(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const out = { questions: {}, eeo: {}, education: {}, links: {}, remote: {}, more: {}, account: { password: '' }, saved: [] };
  for (const field of QUESTION_FIELDS) out.questions[field.key] = pick(field, source.questions?.[field.key], DEFAULT_ANSWERS.questions[field.key]);
  for (const field of EEO_FIELDS) out.eeo[field.key] = pick(field, source.eeo?.[field.key], DEFAULT_ANSWERS.eeo[field.key]);
  for (const field of EDUCATION_FIELDS) {
    const value = source.education?.[field.key];
    out.education[field.key] = value === undefined || value === null ? DEFAULT_ANSWERS.education[field.key] : String(value).trim();
  }
  for (const field of LINK_FIELDS) out.links[field.key] = String(source.links?.[field.key] ?? '').trim();
  // Remote and "more": a field never saved gets its default; one saved empty stays empty (not set).
  for (const [group, fields] of [['remote', REMOTE_FIELDS], ['more', MORE_FIELDS]]) {
    for (const field of fields) {
      const saved = source[group]?.[field.key];
      const fallback = DEFAULT_ANSWERS[group][field.key];
      if (saved === undefined || saved === null) out[group][field.key] = fallback;
      else if (field.options) out[group][field.key] = field.options.find((option) => option.toLowerCase() === String(saved).trim().toLowerCase()) ?? fallback;
      else out[group][field.key] = String(saved).trim().slice(0, 200);
    }
  }
  // A password is kept as typed (spaces and all), up to 128 characters.
  out.account.password = typeof source.account?.password === 'string' ? source.account.password.slice(0, 128) : '';
  out.saved = (Array.isArray(source.saved) ? source.saved : [])
    .filter((item) => item && String(item.question ?? '').trim())
    .slice(0, 500)
    .map((item) => ({ question: String(item.question).trim().slice(0, 600), answer: item.answer }));
  return out;
}

const KEY = 'answers';

/** This Chrome's answers from betaR 1.2.0 for the Profile, as saved (null: none were saved). */
export async function localAnswers(profileId) {
  const { [KEY]: all = {} } = await chrome.storage.local.get(KEY);
  const saved = all[String(profileId || '_default')];
  return saved && typeof saved === 'object' ? saved : null;
}

/** This Profile's answers kept in this Chrome (betaR 1.2.0; the defaults until set). */
export async function answersFor(profileId) {
  return normalizeAnswers(await localAnswers(profileId));
}

export async function saveAnswers(profileId, answers) {
  const { [KEY]: all = {} } = await chrome.storage.local.get(KEY);
  all[String(profileId || '_default')] = normalizeAnswers(answers);
  await chrome.storage.local.set({ [KEY]: all });
  return all[String(profileId || '_default')];
}

/**
 * The Profile as JobMach's Autofill reads it (its profilePublic shape), from an
 * application's `applicant` (GET /api/auto-make/apply/:bidId) and the answers for
 * the page's site (apply/defaults-doc.js effectiveAnswers: the common groups, plus
 * `personal` changes for forms, the Q&A, the site's own questions and which common
 * answers it has its own of). 1.2.0's answers (groups only) work too.
 */
export function profileFor(applicant, answers, profileId, promptKit = '') {
  const a = applicant && typeof applicant === 'object' ? applicant : {};
  const extra = answers && typeof answers === 'object' ? answers : {};
  const personal = extra.personal && typeof extra.personal === 'object' ? extra.personal : {};
  const mine = (key) => String(personal[key] ?? '').trim();
  const set = normalizeAnswers(answers);
  // JobMach types `defaultPassword` into password boxes (and never puts it in a ChatGPT prompt).
  const questions = { ...set.questions, defaultPassword: set.account.password };
  // The Profile's notice period wins over the default "2 weeks" when it has one.
  if (String(a.noticePeriod ?? '').trim() && questions.noticePeriod === DEFAULT_ANSWERS.questions.noticePeriod) {
    questions.noticePeriod = String(a.noticePeriod).trim();
  }
  const education = { ...set.education, startMonth: '', endMonth: '' };
  // The Profile's own education (romva.space Edit Profile → Education) over the built-in defaults;
  // an answer changed on the Defaults tab still wins. Dates come as a pair: the Profile's months and
  // years together, or the Defaults tab's years.
  const own = a.profileEducation && typeof a.profileEducation === 'object' ? a.profileEducation : null;
  if (own) {
    const isDefault = (key) => !education[key] || education[key] === DEFAULT_ANSWERS.education[key];
    if (String(own.school ?? '').trim() && isDefault('school')) Object.assign(education, { school: String(own.school).trim(), schoolPlace: String(own.location ?? '').trim() });
    for (const key of ['degree', 'major']) if (String(own[key] ?? '').trim() && isDefault(key)) education[key] = String(own[key]).trim();
    if (own.startYear && isDefault('startYear')) Object.assign(education, { startYear: own.startYear, startMonth: own.startMonth || '' });
    if (own.endYear && isDefault('endYear')) Object.assign(education, { endYear: own.endYear, endMonth: own.endMonth || '' });
  }
  const years = [education.startYear, education.endYear].filter(Boolean).join('-');
  const first = mine('firstName') || String(a.firstName ?? '').trim();
  const last = mine('lastName') || String(a.lastName ?? '').trim();
  const fullName = mine('firstName') || mine('lastName') ? [first, last].filter(Boolean).join(' ') : String(a.fullName || [a.firstName, a.lastName].filter(Boolean).join(' ')).trim();
  const email = mine('email') || String(a.email ?? '').trim();
  const phone = mine('phone') || String(a.phone ?? '').trim();
  const website = mine('website') || set.links.website || String(a.website ?? '');
  // The real current job, never the company a tailored Resume lists first (the user, 2026-11-30 and again 12-02:
  // "Current Company: Apple — still the same mistake"): Defaults → Personal info, else the Profile's own top job
  // (romva.space's profileCompany, or its work history). Nothing known → empty (the form asks you to set it).
  // 2.7.3 (the user, 2026-12-10: a form's "Current company" got Apple, the Profile's first work entry): the Q&A's
  // "What is your current company?" (Airbnb, per Profile on the Defaults tab) comes first. Emptied there: the
  // Profile's current job (no end date), else its first; never the tailored Resume's company.
  const qaCompany = Array.isArray(extra.qa) ? extra.qa.find((entry) => entry?.id === 'currentCompany') : undefined;
  const qaAnswer = qaCompany ? String(qaCompany.answer ?? '').trim() : DEFAULT_CURRENT_COMPANY;
  const work = Array.isArray(a.profileWork) ? a.profileWork.filter((job) => String(job?.company ?? '').trim()) : [];
  const ownWork = work.find((job) => job.current) ?? work[0] ?? null;
  const currentCompany = qaAnswer || String(ownWork?.company || a.profileCompany || '').trim();
  return {
    id: profileId || 'romva',
    full_name: fullName,
    preferred_name: mine('preferredName'),
    work_emails: email ? [email] : [],
    phone_numbers: phone ? [phone] : [],
    address: mine('address') || String(a.address ?? ''),
    city: mine('city') || String(a.city ?? ''),
    state: mine('state') || String(a.state ?? ''),
    postal_code: mine('zipCode') || String(a.zipCode ?? ''),
    country: mine('country') || String(a.country ?? ''),
    location: mine('location') || String(a.location ?? ''),
    university: education.school ? `${education.school}${years ? ` (${years})` : ''}` : '',
    education,
    linkedin: mine('linkedin') || set.links.linkedin || String(a.linkedin ?? ''),
    github_url: mine('github') || set.links.github || String(a.github ?? '') || String(a.website ?? ''),
    website,
    // The real current job (the user, 2026-11-30): set here, else the Profile's own top job on romva.space,
    // else (an older romva.space) the one its tailored Resume lists first.
    current_company: currentCompany,
    currentCompany,
    current_title: String(a.profileTitle || a.currentTitle || ''),
    // For the age group (betar-rules): the Profile's birth date, else its birth year.
    birth_date: String(a.dateOfBirth ?? '').trim(),
    birth_year: String(a.birthYear ?? '').trim(),
    // Only into a field that asks for that site (X / Twitter, Facebook).
    twitter_url: mine('twitter') || set.links.twitter || String(a.twitter ?? ''),
    facebook_url: mine('facebook') || set.links.facebook || String(a.facebook ?? ''),
    // The Profile's own work history with its dates (romva.space Edit Profile → Work experience).
    work_history: Array.isArray(a.profileWork) ? a.profileWork : [],
    // A photo for a "Photo" / "Headshot" upload: the Profile's own (romva.space), else betaR's photo.jpg.
    photo_url: String(a.photoUrl ?? '').trim(),
    middle_name: String(a.middleName ?? '').trim(),
    county: String(a.county ?? '').trim(),
    application_answers: {
      questions,
      eeo: { ...set.eeo },
      remote: { ...set.remote },
      more: { ...set.more },
      saved: set.saved,
      // betaR 2.9.0: the Profile's own answers by every wording (romva.space Edit Profile → Questions).
      profileQa: Array.isArray(extra.profileQa) ? extra.profileQa : [],
      // betaR 1.3.0 (autofill/betar-rules.js): the questions and answers, this site's own, and its switch.
      qa: Array.isArray(extra.qa) ? extra.qa : [],
      siteQa: Array.isArray(extra.siteQa) ? extra.siteQa : [],
      siteSet: Array.isArray(extra.siteSet) ? extra.siteSet : [],
      site: String(extra.siteId ?? ''),
    },
    promptKit: String(promptKit || '').trim(),
  };
}
