/**
 * betaR — the answers Autofill gives an application form (JobMach's profile
 * answers: autofill/application-autofill-profile.js reads them).
 *
 * Kept per Profile in this Chrome (chrome.storage.local "answers"), set on the
 * dashboard's Answers card. They start from the answers confirmed for this
 * Profile's forms (altv/ANSWERS.md); the name, email, phone, links and address
 * come from the Profile on romva.space, with each application.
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

/** Links that overrule the Profile's (empty: the Profile's own). */
export const LINK_FIELDS = [
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'github', label: 'GitHub' },
  { key: 'website', label: 'Portfolio / website' },
];

/**
 * Job-site accounts (Workday, iCIMS, Taleo…: one account per company site). With a
 * password, auto apply signs in, or creates the account, with the Profile's email; it is
 * also typed into a password box inside an application form. Kept only in this Chrome,
 * never sent to romva.space or to ChatGPT (JobMach's prompt drops every *password* key).
 */
export const ACCOUNT_FIELDS = [{ key: 'password', label: 'Password for job-site accounts', secret: true }];

/** The confirmed answers (altv/ANSWERS.md): where a Profile has set nothing else. */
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
  links: { linkedin: '', github: '', website: '' },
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
  const out = { questions: {}, eeo: {}, education: {}, links: {}, account: { password: '' }, saved: [] };
  for (const field of QUESTION_FIELDS) out.questions[field.key] = pick(field, source.questions?.[field.key], DEFAULT_ANSWERS.questions[field.key]);
  for (const field of EEO_FIELDS) out.eeo[field.key] = pick(field, source.eeo?.[field.key], DEFAULT_ANSWERS.eeo[field.key]);
  for (const field of EDUCATION_FIELDS) {
    const value = source.education?.[field.key];
    out.education[field.key] = value === undefined || value === null ? DEFAULT_ANSWERS.education[field.key] : String(value).trim();
  }
  for (const field of LINK_FIELDS) out.links[field.key] = String(source.links?.[field.key] ?? '').trim();
  // A password is kept as typed (spaces and all), up to 128 characters.
  out.account.password = typeof source.account?.password === 'string' ? source.account.password.slice(0, 128) : '';
  out.saved =(Array.isArray(source.saved) ? source.saved : [])
    .filter((item) => item && String(item.question ?? '').trim())
    .slice(0, 50)
    .map((item) => ({ question: String(item.question).trim().slice(0, 600), answer: item.answer }));
  return out;
}

const KEY = 'answers';

/** This Profile's answers (the defaults until set on the dashboard). */
export async function answersFor(profileId) {
  const { [KEY]: all = {} } = await chrome.storage.local.get(KEY);
  return normalizeAnswers(all[String(profileId || '_default')]);
}

export async function saveAnswers(profileId, answers) {
  const { [KEY]: all = {} } = await chrome.storage.local.get(KEY);
  all[String(profileId || '_default')] = normalizeAnswers(answers);
  await chrome.storage.local.set({ [KEY]: all });
  return all[String(profileId || '_default')];
}

/**
 * The Profile as JobMach's Autofill reads it (its profilePublic shape), from an
 * application's `applicant` (GET /api/auto-make/apply/:bidId) and this Profile's answers.
 */
export function profileFor(applicant, answers, profileId, promptKit = '') {
  const a = applicant && typeof applicant === 'object' ? applicant : {};
  const set = normalizeAnswers(answers);
  // JobMach types `defaultPassword` into password boxes (and never puts it in a ChatGPT prompt).
  const questions = { ...set.questions, defaultPassword: set.account.password };
  // The Profile's notice period wins over the default "2 weeks" when it has one.
  if (String(a.noticePeriod ?? '').trim() && questions.noticePeriod === DEFAULT_ANSWERS.questions.noticePeriod) {
    questions.noticePeriod = String(a.noticePeriod).trim();
  }
  const education = { ...set.education };
  const years = [education.startYear, education.endYear].filter(Boolean).join('-');
  return {
    id: profileId || 'romva',
    full_name: String(a.fullName || [a.firstName, a.lastName].filter(Boolean).join(' ')).trim(),
    work_emails: a.email ? [String(a.email)] : [],
    phone_numbers: a.phone ? [String(a.phone)] : [],
    address: String(a.address ?? ''),
    city: String(a.city ?? ''),
    state: String(a.state ?? ''),
    postal_code: String(a.zipCode ?? ''),
    country: String(a.country ?? ''),
    location: String(a.location ?? ''),
    university: education.school ? `${education.school}${years ? ` (${years})` : ''}` : '',
    education,
    linkedin: set.links.linkedin || String(a.linkedin ?? ''),
    github_url: set.links.github || String(a.github ?? '') || String(a.website ?? ''),
    website: set.links.website || String(a.website ?? ''),
    current_company: String(a.currentCompany ?? ''),
    currentCompany: String(a.currentCompany ?? ''),
    current_title: String(a.currentTitle ?? ''),
    application_answers: { questions, eeo: { ...set.eeo }, saved: set.saved },
    promptKit: String(promptKit || '').trim(),
  };
}
