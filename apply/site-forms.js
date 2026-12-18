/**
 * betaR — the job sites' default forms (the dashboard's Defaults tab), the
 * default questions and answers for every site, and which site a page is on.
 *
 * Pure data and helpers, no extension APIs: read by the background (which
 * answers each page), the dashboard and the unit tests.
 *
 * A site's form lists its questions in its own words, each with where its
 * answer comes from:
 *   p     the Profile (Personal info; a change there is for forms only)
 *   c     a common answer (apply/answers.js groups: "questions.howDidYouHear"); the site may have its own
 *   q     a default question and answer for all sites (DEFAULT_QA); the site may have its own
 *   s     a question only this site asks (SITE_QA)
 *   app   each application's own (its Resume, cover letter, the posted salary…), or betaR itself
 *   gpt   ChatGPT, from the job post and the Resume
 */

/** The job sites with a form of their own; "other" is every other form. */
export const SITES = [
  { id: 'workday', name: 'Workday', hosts: ['myworkdayjobs.com', 'myworkdaysite.com', 'workday.com'], note: 'myworkdayjobs.com · an account on each company site · several steps, then Review' },
  { id: 'greenhouse', name: 'Greenhouse', hosts: ['greenhouse.io'], note: 'boards.greenhouse.io, job-boards.greenhouse.io · one page; sometimes a security code by email' },
  { id: 'lever', name: 'Lever', hosts: ['lever.co'], note: 'jobs.lever.co · one page' },
  { id: 'ashby', name: 'Ashby', hosts: ['ashbyhq.com'], note: 'jobs.ashbyhq.com · one page' },
  { id: 'icims', name: 'iCIMS', hosts: ['icims.com'], note: 'icims.com · email first, then password · several pages' },
  { id: 'smartrecruiters', name: 'SmartRecruiters', hosts: ['smartrecruiters.com'], note: '“I’m interested” first · two pages' },
  { id: 'workable', name: 'Workable', hosts: ['workable.com'], note: 'apply.workable.com · one page; it reads the Resume' },
  { id: 'bamboohr', name: 'BambooHR', hosts: ['bamboohr.com'], note: '<company>.bamboohr.com · one page' },
  { id: 'jobvite', name: 'Jobvite', hosts: ['jobvite.com'], note: 'jobs.jobvite.com · one page' },
  { id: 'taleo', name: 'Taleo', hosts: ['taleo.net'], note: 'taleo.net · an account · many pages' },
  { id: 'successfactors', name: 'SuccessFactors', hosts: ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu'], note: 'successfactors.com · an account' },
  // From the forms survey (2026-12-01): job sites common in romva's applications whose forms were read.
  { id: 'rippling', name: 'Rippling', hosts: ['rippling.com', 'rippling-ats.com'], note: 'ats.rippling.com · one page' },
  { id: 'jazzhr', name: 'JazzHR', hosts: ['applytojob.com', 'jazzhr.com', 'jazz.co'], note: '<company>.applytojob.com · one page' },
  { id: 'breezy', name: 'Breezy', hosts: ['breezy.hr'], note: '<company>.breezy.hr · one page' },
  { id: 'dayforce', name: 'Dayforce', hosts: ['dayforcehcm.com'], note: 'jobs.dayforcehcm.com · an account or a guest form · Ant Design lists' },
  { id: 'paylocity', name: 'Paylocity', hosts: ['paylocity.com'], note: 'recruiting.paylocity.com · one long page' },
  { id: 'other', name: 'Other sites', hosts: [], note: 'any other form: the common answers first, then ChatGPT' },
];

export const SITE_IDS = SITES.map((site) => site.id);
export const siteName = (id) => SITES.find((site) => site.id === id)?.name ?? 'Other sites';

/**
 * Auto-submit on a site: 'on' (filled and submitted by itself), 'dry' (filled page by page,
 * then left for you at the final Submit, with a report), 'off' (left for you, not filled).
 * A site starts in Dry run: Auto-submit goes on once a dry run on its real forms was right.
 */
export const AUTO_SUBMIT = ['on', 'dry', 'off'];
export const DEFAULT_AUTO_SUBMIT = 'dry';

/** The site a page is on, from its address ('other' when it is none of them). */
export function siteForUrl(url) {
  let host = '';
  try {
    host = new URL(String(url || '')).hostname.toLowerCase();
  } catch {
    return 'other';
  }
  for (const site of SITES) if (site.hosts.some((domain) => host === domain || host.endsWith(`.${domain}`))) return site.id;
  return 'other';
}

/** Personal info: the Profile's, changed here for application forms only (the Profile is changed on romva.space). */
export const PERSONAL_FIELDS = [
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'preferredName', label: 'Preferred name', optional: true, hint: 'Empty: the first name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'address', label: 'Address line 1' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'zipCode', label: 'Postal code' },
  { key: 'country', label: 'Country' },
  { key: 'location', label: 'Location (city, state)' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'github', label: 'GitHub', optional: true },
  { key: 'website', label: 'Portfolio / website', optional: true },
  { key: 'twitter', label: 'X / Twitter', optional: true, hint: 'Only a field that asks for X / Twitter gets it' },
  { key: 'facebook', label: 'Facebook', optional: true, hint: 'Only a field that asks for Facebook gets it' },
  // Current company: since 2.7.3 a question in the Q&A ("What is your current company?" = Airbnb), not here.
];

/** The Profile's personal info, from romva.space's Profile (GET /api/profiles/:id → profile) or an application's applicant. */
export function personalFromProfile(source) {
  const p = source && typeof source === 'object' ? source : {};
  const pick = (...keys) => {
    for (const key of keys) {
      const value = p[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
  };
  return {
    firstName: pick('firstName'),
    lastName: pick('lastName'),
    preferredName: p.hasPreferredName ? pick('preferredFirstName') : pick('preferredName'),
    email: pick('email'),
    phone: pick('phone'),
    address: pick('addressLine', 'address'),
    city: pick('city'),
    state: pick('state'),
    zipCode: pick('zipCode'),
    country: pick('country'),
    location: pick('location'),
    linkedin: pick('linkedinUrl', 'linkedin'),
    github: pick('githubUrl', 'github'),
    website: pick('portfolioUrl', 'website'),
  };
}

const YES_NO = ['', 'Yes', 'No'];

/**
 * The default questions and answers for every site. `rule`: found by betaR's own rule for it
 * (autofill/betar-rules.js, by id), which may ask more than the words here (the note says
 * when). `match`: the words that find the question on a form (a regular expression over the
 * question in lower case); `yesNo`: only a Yes / No (or choice) question takes it.
 * An empty answer is "Not set": ChatGPT decides (never made up). The first ones are the
 * confirmed answers (altv/ANSWERS.md); the rest are its "Not set yet" list.
 */
export const DEFAULT_QA = [
  // The user, 2026-12-10 (a form's "Current company" got Apple): the current company / employer is Airbnb, the
  // Resume's current job, for every field that asks it; never the company a tailored Resume or the Profile lists first.
  { id: 'currentCompany', question: 'What is your current company (current employer)?', answer: 'Airbnb', rule: true, when: 'every Current company / Current employer / Most recent employer field; empty: the Profile’s current job on romva.space' },
  // The user, 2026-12-10 (Greenhouse: "select all locations where you could work onsite … or 'Remote only'"): Remote only.
  { id: 'officeHubs', question: 'Which office locations could you work on-site or hybrid from? (pick all that apply)', answer: 'Remote only', rule: true, when: 'tick boxes / lists of office locations with a remote choice ("Remote only"): only that choice is picked' },
  { id: 'referred', question: 'Were you referred by a current employee?', answer: 'No', options: YES_NO, rule: true },
  { id: 'knowsSomeone', question: 'Do you know anyone who works here (relatives, family, friends)?', answer: 'No', options: YES_NO, rule: true },
  { id: 'criminal', question: 'Have you ever been convicted of a felony or misdemeanor?', answer: 'No', options: YES_NO, rule: true },
  { id: 'student', question: 'Are you currently a student (full- or part-time)?', answer: 'No', options: YES_NO, rule: true },
  { id: 'sms', question: 'Do you agree to receive text messages (SMS) about your application?', answer: 'Yes', options: YES_NO, rule: true },
  { id: 'sanctions', question: 'Are you a citizen or resident of Cuba, Iran, North Korea, Syria or Crimea (OFAC, export control)?', answer: 'No', options: YES_NO, rule: true },
  { id: 'clearanceWilling', question: 'Are you willing to obtain a security clearance?', answer: 'Yes', options: YES_NO, rule: true },
  { id: 'topSecret', question: 'Do you hold an active Top Secret / TS/SCI clearance or a polygraph?', answer: 'No', options: YES_NO, rule: true, when: 'when the security clearance (common answers) is not Top Secret or TS/SCI' },
  { id: 'under18', question: 'Are you under 18?', answer: 'No', options: YES_NO, rule: true },
  { id: 'livesInUs', question: 'Do you live in the United States?', answer: 'Yes', options: YES_NO, rule: true, when: 'when the Profile has a US address' },
  { id: 'usHours', question: 'Can you work during US (Eastern / Pacific) business hours?', answer: 'Yes', options: YES_NO, rule: true },
  { id: 'bachelors', question: 'Do you have a bachelor’s degree (or higher)?', answer: 'Yes', options: YES_NO, rule: true, when: 'when the Education degree is a bachelor’s or higher' },
  { id: 'rightToWork', question: 'What is the source of your right to work?', answer: 'Citizen', rule: true, when: 'for a US citizen (common answers)' },
  { id: 'citizenship', question: 'Country of citizenship / nationality', answer: 'United States', rule: true, when: 'for a US citizen (common answers)' },
  { id: 'legalComments', question: 'Comments about your legal status / work authorization', answer: 'I am a U.S. citizen, authorized to work in the United States without sponsorship.', long: true, rule: true, when: 'for a US citizen (common answers)' },
  // Not set yet: ChatGPT decides until one is chosen here.
  { id: 'driversLicense', question: 'Do you have a valid driver’s license?', answer: '', options: YES_NO, yesNo: true, match: String.raw`driver'?s'? licen[cs]e|driving licen[cs]e` },
  { id: 'transportation', question: 'Do you have reliable transportation?', answer: '', options: YES_NO, yesNo: true, match: String.raw`reliable (means of )?transportation|(own|access to) (a |an )?(car|vehicle|automobile)` },
  { id: 'travel', question: 'Are you willing to travel for work?', answer: 'No', options: YES_NO, yesNo: true, match: String.raw`(willing|able|open) (and able )?to travel|travel (up to|requirement|is required|of up to)|\d+ ?% (of the time )?travel` },
  { id: 'onsite', question: 'Are you able to work on-site or hybrid (in the office some days)?', answer: 'No', options: YES_NO, yesNo: true, match: String.raw`\bon[- ]?site\b|\bhybrid\b|in[- ](the |our )?office|(commute|report) to (the|our|an) office|days (a|per) week (in|at) (the|our)` },
  { id: 'overtime', question: 'Are you willing to work overtime, weekends or nights?', answer: '', options: YES_NO, yesNo: true, match: String.raw`\bovertime\b|work (on )?(weekends|nights|evenings|holidays)|weekend (work|shifts?)|night shifts?|evening shifts?` },
  { id: 'onCall', question: 'Are you comfortable with on-call rotations?', answer: '', options: YES_NO, yesNo: true, match: String.raw`\bon[- ]call\b` },
  { id: 'appliedBefore', question: 'Have you applied to this company before?', answer: 'No', options: YES_NO, yesNo: true, match: String.raw`(have|did) you (ever )?(previously )?appl(y|ied) (to|for|with|at)|applied (here|to (this|our) company|with us)( before| previously)?|previously applied` },
  { id: 'terminated', question: 'Have you ever been dismissed or asked to resign from a job?', answer: '', options: YES_NO, yesNo: true, match: String.raw`(have|were) you (ever )?(been )?(terminated|dismissed|fired|discharged|let go|asked to resign)` },
  { id: 'conflictOfInterest', question: 'Do you have a conflict of interest or an outside business activity?', answer: '', options: YES_NO, yesNo: true, match: String.raw`conflicts? of interest|outside (business|employment) (activit|interest)` },
  { id: 'essentialFunctions', question: 'Can you perform the essential functions of the job, with or without reasonable accommodation?', answer: 'Yes', options: YES_NO, yesNo: true, match: String.raw`essential (job )?functions|with or without (a )?(reasonable )?accommodation` },
  { id: 'militaryService', question: 'Have you served in the U.S. military?', answer: 'No', options: YES_NO, yesNo: true, match: String.raw`(served|serving|service) in the (u\.?s\.? )?(armed forces|military)|military service|currently serving` },
  { id: 'militarySpouse', question: 'Are you a military spouse or dependent?', answer: '', options: YES_NO, yesNo: true, match: String.raw`military (spouse|dependent|family member)|spouse of (a|an) (service member|military)` },
  { id: 'governmentOfficial', question: 'Are you (or a relative) a government official or employee?', answer: '', options: YES_NO, yesNo: true, match: String.raw`government (official|employee|entity)|public official|foreign official|politically exposed` },
  { id: 'nda', question: 'Are you willing to sign a non-disclosure (confidentiality) agreement?', answer: '', options: YES_NO, yesNo: true, match: String.raw`non[- ]?disclosure|confidentiality agreement|\bnda\b` },
  { id: 'creditCheck', question: 'Are you willing to undergo a credit check?', answer: '', options: YES_NO, yesNo: true, match: String.raw`credit (check|history|report)` },
  { id: 'english', question: 'How well do you speak English?', answer: '', options: ['', 'Native', 'Fluent', 'Professional'], match: String.raw`english (proficiency|fluency|level)|how well do you (speak|write|read) english|level of english|fluent in english` },
  { id: 'pronouns', question: 'What are your pronouns?', answer: '', options: ['', 'He/him', 'She/her', 'They/them', 'I prefer not to say'], match: String.raw`\bpronouns?\b` },
  { id: 'prefix', question: 'Prefix / title (Mr., Ms., Dr.)', answer: '', options: ['', 'Mr.', 'Ms.', 'Mrs.', 'Mx.', 'Dr.'], match: String.raw`^(name )?prefix\b|^salutation\b|^honorific\b|^title \(mr` },
];

/**
 * A site's own answer while no bidder has set one: what its forms are known to take there
 * (Workday's "How Did You Hear About Us?" lists offer Indeed, not Jobright AI).
 */
export const SITE_DEFAULTS = {
  workday: { 'questions.howDidYouHear': 'Indeed' },
};

/** Questions only one site asks (its Q&A starts with these; a bidder adds more on its page). */
export const SITE_QA = {
  workday: [
    { id: 'wd.phoneDevice', question: 'Phone Device Type', answer: '', options: ['', 'Mobile', 'Home', 'Work'], match: String.raw`phone device type|^device type` },
  ],
};

const p = (label, key) => ({ label, p: key });
const c = (label, key, note) => ({ label, c: key, ...(note ? { note } : {}) });
const q = (label, id) => ({ label, q: id });
const s = (label, id) => ({ label, s: id });
const app = (label, info) => ({ label, app: info });
const gpt = (label, info = 'ChatGPT decides from the job post and the Resume') => ({ label, gpt: info });

const SALARY_NOTE = 'The middle of the posted range wins when the job post has one.';
const name = () => [p('First Name', 'firstName'), p('Last Name', 'lastName'), p('Email', 'email'), p('Phone', 'phone')];
const auth = () => [
  c('Are you legally authorized to work in the United States?', 'questions.workAuthorized'),
  c('Will you now or in the future require sponsorship for employment visa status?', 'questions.needsSponsorship'),
];
const eeo = () => [c('Gender', 'eeo.gender'), c('Race / Ethnicity', 'eeo.race'), c('Veteran Status', 'eeo.veteran'), c('Disability Status', 'eeo.disability')];
const RESUME = app('Resume/CV', 'Each application: its Resume PDF');
const PASSWORD = app('Password', 'The job-site password (Common answers → Job-site account)');

/** Each site's form, in its own words: { title, rows }. */
export const FORMS = {
  workday: [
    {
      title: '1 · My Information',
      rows: [
        c('How Did You Hear About Us?', 'questions.howDidYouHear', 'Workday’s lists offer Indeed, not Jobright AI: Indeed (else Company Career Site) unless set here.'),
        c('Have you previously worked for this company?', 'questions.previouslyEmployed'),
        p('Country', 'country'),
        p('Legal Name: First Name', 'firstName'),
        p('Legal Name: Last Name', 'lastName'),
        p('Preferred Name', 'preferredName'),
        p('Address Line 1', 'address'),
        p('City', 'city'),
        p('State', 'state'),
        p('Postal Code', 'zipCode'),
        p('Email Address', 'email'),
        s('Phone Device Type', 'wd.phoneDevice'),
        app('Country Phone Code', 'United States of America (+1), with the phone number'),
        p('Phone Number', 'phone'),
      ],
    },
    {
      title: '2 · My Experience',
      rows: [
        app('Work Experience 1, 2, 3… (title, company, dates)', 'Each application: the jobs on its Resume'),
        c('Education: School or University', 'education.school'),
        c('Education: Degree', 'education.degree'),
        c('Education: Field of Study', 'education.major'),
        RESUME,
        p('LinkedIn', 'linkedin'),
        p('Websites', 'website'),
      ],
    },
    {
      title: '3 · Application Questions',
      rows: [...auth(), c('Desired salary', 'questions.desiredSalary', SALARY_NOTE), c('Are you willing to relocate?', 'questions.willingToRelocate'), q('Are you currently a student?', 'student'), gpt('Any other question on this page')],
    },
    {
      title: '4 · Voluntary Disclosures',
      rows: [c('Gender', 'eeo.gender'), c('Ethnicity', 'eeo.race'), c('Hispanic or Latino', 'eeo.hispanicLatino'), c('Veteran Status', 'eeo.veteran'), app('I have read and consent to the terms and conditions', 'Ticked (every agreement box)')],
    },
    { title: '5 · Self Identify', rows: [app('Name', "The Profile's full name"), app('Date', "Today's date"), c('Please check one of the boxes below (disability)', 'eeo.disability')] },
    { title: '6 · Review', rows: [app('Submit', 'Pressed by itself only when this site is on Auto-submit')] },
  ],
  greenhouse: [
    {
      title: 'Contact',
      rows: [...name(), p('Preferred First Name', 'preferredName'), p('Location (City)', 'location'), RESUME, app('Cover Letter', 'Each application: its cover letter PDF'), p('LinkedIn Profile', 'linkedin'), p('Website', 'website')],
    },
    {
      title: 'Questions',
      rows: [...auth(), c('How did you hear about this job?', 'questions.howDidYouHear'), c('Desired salary', 'questions.desiredSalary', SALARY_NOTE), q('Were you referred by a current employee?', 'referred'), gpt('Any other question')],
    },
    { title: 'Voluntary Self-Identification', rows: [c('Gender', 'eeo.gender'), c('Are you Hispanic/Latino?', 'eeo.hispanicLatino'), c('Race', 'eeo.race'), c('Veteran Status', 'eeo.veteran'), c('Disability Status', 'eeo.disability')] },
    { title: 'After Submit', rows: [app('Security code sent to the email', 'Left for you (Needs you): betaR cannot read the email')] },
  ],
  lever: [
    { title: 'Submit your application', rows: [RESUME, app('Full name', "The Profile's full name"), p('Email', 'email'), p('Phone', 'phone'), app('Current company', 'Each application: the top job on its Resume'), p('Current location', 'location')] },
    { title: 'Links', rows: [p('LinkedIn URL', 'linkedin'), p('GitHub URL', 'github'), p('Portfolio URL', 'website'), app('Other website', 'Left empty')] },
    { title: 'Additional information', rows: [gpt('Additional information (optional)', 'Left empty (optional)')] },
    { title: 'U.S. Equal Employment Opportunity', rows: eeo() },
  ],
  ashby: [
    {
      title: 'Application',
      rows: [
        app('Name / Legal Name', "The Profile's full name"),
        p('Email', 'email'),
        p('Phone', 'phone'),
        p('Location (the list Ashby searches as you type)', 'location'),
        RESUME,
        app('Cover letter', 'Each application: its cover letter PDF, or its text in a text box; no cover letter field: its text in “Anything else you’d like us to know?”'),
        p('LinkedIn', 'linkedin'),
        p('GitHub', 'github'),
        p('Portfolio (also “a link to your portfolio and password”)', 'website'),
        app('X / Twitter, a referrer’s name', 'Left empty'),
      ],
    },
    {
      title: 'Questions',
      rows: [
        ...auth(),
        app('Where do you plan on working from (payroll tax)?', "The Profile's city and state"),
        c('What is your expected compensation?', 'questions.desiredSalary', SALARY_NOTE),
        c('What time zone are you in?', 'remote.timeZone'),
        c('How many hours can you overlap with a US team?', 'remote.overlap'),
        gpt('Any other question, required or optional', 'ChatGPT, without “without using AI” in the question it is sent'),
        app('Puzzles (“a string whose sha256 hash starts with…”, “figure out the secret”)', 'Left empty; a required one is left for you'),
      ],
    },
    { title: 'Demographics (voluntary)', rows: [...eeo(), c('Hispanic or Latino', 'eeo.hispanicLatino')] },
  ],
  icims: [
    { title: '1 · Sign in (email first, then password)', rows: [p('Email Address', 'email'), PASSWORD] },
    { title: '2 · Contact Information', rows: [p('First Name', 'firstName'), p('Last Name', 'lastName'), p('Address', 'address'), p('City', 'city'), p('State', 'state'), p('Zip Code', 'zipCode'), p('Phone', 'phone')] },
    {
      title: '3 · Questions',
      rows: [...auth(), c('Highest level of education', 'education.degree'), c('Desired salary', 'questions.desiredSalary', SALARY_NOTE), c('Are you 18 years of age or older?', 'questions.over18'), q('Have you ever been convicted of a felony?', 'criminal')],
    },
    { title: '4 · EEO', rows: eeo() },
  ],
  smartrecruiters: [
    { title: '1 · “I’m interested”', rows: [app('I’m interested', 'Pressed by itself')] },
    { title: '2 · Your details', rows: [...name(), p('City', 'city'), RESUME, gpt('Message to the hiring team (optional)', 'Left empty (optional)')] },
    { title: '3 · Screening', rows: [...auth(), c('Notice period', 'questions.noticePeriod')] },
    { title: '4 · Diversity (voluntary)', rows: eeo() },
  ],
  workable: [
    { title: 'Personal information', rows: [...name(), p('Address', 'address'), app('Resume', 'Each application: its Resume PDF (Workable reads it)')] },
    { title: 'Profile', rows: [gpt('Summary (optional)', 'Left empty (optional)'), app('Cover letter', 'Each application: its cover letter')] },
    { title: 'Questions', rows: [...auth(), c('Expected salary', 'questions.desiredSalary', SALARY_NOTE)] },
  ],
  bamboohr: [
    { title: 'Application', rows: [...name(), p('Address', 'address'), p('City', 'city'), p('State', 'state'), p('ZIP', 'zipCode'), app('Resume / Cover letter', 'Each application: its two PDFs')] },
    {
      title: 'More',
      rows: [
        app('Date Available', 'Tomorrow (the next Monday from Thursday to Sunday)'),
        c('Desired Pay', 'questions.desiredSalary', SALARY_NOTE),
        c('How did you hear about this job?', 'questions.howDidYouHear'),
        p('LinkedIn Profile URL', 'linkedin'),
        p('Website, Blog, or Portfolio', 'website'),
        app('Who referred you?', 'Left empty (never your own name)'),
      ],
    },
  ],
  jobvite: [
    { title: 'Application', rows: [...name(), RESUME, c('How did you hear about us?', 'questions.howDidYouHear')] },
    { title: 'EEO', rows: eeo() },
  ],
  taleo: [
    { title: '1 · Account', rows: [p('Email (user name)', 'email'), PASSWORD] },
    { title: '2 · Personal Information', rows: [p('First Name', 'firstName'), p('Last Name', 'lastName'), p('Address', 'address'), p('City', 'city'), p('Zip/Postal Code', 'zipCode'), p('Primary Number', 'phone')] },
    { title: '3 · Questionnaire', rows: [...auth(), q('Have you ever been convicted of a crime?', 'criminal'), gpt('Any other question')] },
    { title: '4 · E-Signature', rows: [app('Full name as signature', "The Profile's full name")] },
  ],
  successfactors: [
    { title: '1 · Account', rows: [p('Email', 'email'), PASSWORD] },
    { title: '2 · Candidate profile', rows: [p('First Name', 'firstName'), p('Last Name', 'lastName'), p('Cell Phone', 'phone'), p('City', 'city'), RESUME] },
    { title: '3 · Questions', rows: [...auth(), c('Desired salary', 'questions.desiredSalary', SALARY_NOTE)] },
  ],
  // The five below were written from the forms survey (2026-12-01: 22 Rippling, 3 JazzHR, 3 Breezy, 1 Paylocity form read).
  rippling: [
    {
      title: 'Application',
      rows: [
        RESUME,
        app('Cover letter', 'Each application: its cover letter PDF'),
        p('First name', 'firstName'),
        p('Last name', 'lastName'),
        p('Email', 'email'),
        p('Phone number', 'phone'),
        p('Location', 'location'),
        app('Current company', "The Profile's real current job (never a tailored Resume's first company)"),
        app('Pronouns', "From the Profile's gender (He/Him/His)"),
        q('Check yes or no to indicate your agreement to receive text messages', 'sms'),
        gpt('Any other question'),
      ],
    },
    { title: 'Voluntary self-identification', rows: [c('Gender', 'eeo.gender'), c('Are you Hispanic/Latino?', 'eeo.hispanicLatino'), c('Please identify your race', 'eeo.race'), c('Veteran status', 'eeo.veteran')] },
    { title: 'Not questions', rows: [app('All departments / All job types / All locations / Display language', 'The job board’s own filters: left alone')] },
  ],
  jazzhr: [
    {
      title: 'Application',
      rows: [
        p('First Name', 'firstName'),
        p('Last Name', 'lastName'),
        p('Email Address', 'email'),
        p('Phone', 'phone'),
        p('Address', 'address'),
        p('City', 'city'),
        p('State/Province', 'state'),
        p('Postal', 'zipCode'),
        RESUME,
        p('LinkedIn Profile URL', 'linkedin'),
        p('Website, Blog or Portfolio', 'website'),
      ],
    },
    {
      title: 'Questions',
      rows: [
        app("What's your citizenship / employment eligibility?", 'The U.S. citizen option'),
        c('Desired salary', 'questions.desiredSalary', SALARY_NOTE),
        c('Are you 18 years of age or older?', 'questions.over18'),
        app('Earliest start date?', 'Tomorrow (the next Monday from Thursday to Sunday)'),
        gpt('In 150 characters or fewer, tell us what makes you unique', 'ChatGPT, within the length asked'),
      ],
    },
  ],
  breezy: [
    {
      title: 'Application',
      rows: [
        RESUME,
        app('Full Name', "The Profile's full name"),
        p('Email Address', 'email'),
        p('Phone Number', 'phone'),
        app('By providing your phone number you agree to receive information… (SMS)', 'Ticked'),
        p('Address', 'address'),
        app('Cover Letter (a text box)', 'Each application: its cover letter text'),
      ],
    },
    {
      title: 'Questions',
      rows: [
        ...auth(),
        app('Desired Salary · currency · period', 'The salary (posted range’s middle, else the common answer), USD, yearly'),
        c('How did you learn about this job opening?', 'questions.howDidYouHear'),
        app('We operate on Eastern Standard Time (EST) hours…', 'Yes (US business hours)'),
        app('If offered the position, can you provide documentation that you are eligible to work?', 'Yes'),
        gpt('Experience summary and any other question'),
      ],
    },
  ],
  dayforce: [
    { title: '1 · Sign in or apply as a guest', rows: [p('Email', 'email'), PASSWORD] },
    {
      title: '2 · Personal Information',
      rows: [
        p('First Name', 'firstName'),
        p('Last Name', 'lastName'),
        app('Mobile Phone Number (code: us +1)', 'The Profile’s phone without +1, its code list set to us +1'),
        app('Home Phone Number', 'Left empty (the Profile’s phone is a mobile)'),
        app('Preferred Contact Method', 'Email'),
        p('Country', 'country'),
        p('State/Province', 'state'),
        c('How did you hear about this job?', 'questions.howDidYouHear', 'Indeed (Jobright when the list has it)'),
      ],
    },
    { title: '3 · Questions', rows: [...auth(), gpt('Any other question')] },
  ],
  paylocity: [
    {
      title: 'Application',
      rows: [
        RESUME,
        p('First Name', 'firstName'),
        p('Last Name', 'lastName'),
        app('Middle Name', "The Profile's, else left empty"),
        p('Preferred First Name', 'preferredName'),
        p('Email Address', 'email'),
        p('Mobile Number', 'phone'),
        q('We may use SMS during the hiring process. Do you give us permission?', 'sms'),
        p('Address Line 1', 'address'),
        app('Address Line 2', 'Left empty'),
        p('City', 'city'),
        app('County', "The Profile's county, else ChatGPT"),
        p('State', 'state'),
        p('Zip Code', 'zipCode'),
      ],
    },
    {
      title: 'Questions',
      rows: [
        app('Available to Start', 'Tomorrow (the next Monday from Thursday to Sunday)'),
        p('LinkedIn Profile URL', 'linkedin'),
        c('Desired Salary', 'questions.desiredSalary', SALARY_NOTE),
        c('How did you hear about us?', 'questions.howDidYouHear'),
        app('Referred By', 'Left empty (nobody referred you)'),
        c('Have you worked with us before?', 'questions.previouslyEmployed'),
        gpt('Any other question'),
      ],
    },
  ],
  other: [
    {
      title: 'Any other site',
      rows: [...name(), p('Location / City', 'location'), c('How did you hear about us?', 'questions.howDidYouHear'), ...auth(), c('Desired salary', 'questions.desiredSalary', SALARY_NOTE), gpt('Any question not known')],
    },
    {
      title: 'Never auto-applied',
      rows: [
        app('LinkedIn, Indeed, Dice, ZipRecruiter, Glassdoor, Wellfound', 'Left for you: they block accounts that apply by bot'),
        app('Toptal, Turing, Arc, Upwork…', 'Left for you: talent platforms (one profile and tests)'),
      ],
    },
  ],
};
