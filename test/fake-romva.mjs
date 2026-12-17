/**
 * A fake romva.space for betaR's end-to-end test (test/e2e.mjs): the API routes
 * betaR calls with the token, and the job pages to apply to —
 *   /jobs/1   a one-page form (name, email, phone, Resume, work authorization, sponsorship, EEO)
 *   /jobs/2   a two-page form (Next, then Submit)
 *   /jobs/3   a sign-in page that never takes the password (left for the person)
 *   /jobs/4   a one-page form opened with romva.space's Apply button (filled, the person submits)
 *   /wd/acme-wd/job     a Workday-style site: Apply → Apply Manually → Create Account → 5 steps → Submit
 *   /wd/globex-wd/job   the same, where the account exists already (Create Account fails → Sign In)
 *   /jobs/7   a form whose Submit asks for the security code sent to the email (romva.space's /api/mail/code hands it over)
 *   /jobs/8   a company page showing the application in a frame (opened itself)
 *   /jobvite/11  on jobs.jobvite.com (the test maps the host here): the site's own answers
 *   /taleo/12    on acme.taleo.net: Taleo is in Dry run (filled, left for the person)
 * and the Profile's shared answer defaults (apply-defaults, its History, saved
 * answers, the job-site password), starting at version 1 as another bidder saved it.
 * A submitted form is kept (its body), to check what was sent.
 */
import http from 'node:http';

export const PASSWORD = 'Betar!Test-2026';

// A tiny valid PDF ("Resume").
const PDF = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
).toString('base64');

const APPLICANT = {
  firstName: 'Jordan',
  lastName: 'Tester',
  fullName: 'Jordan Tester',
  email: 'jordan.tester@example.com',
  phone: '+12135550100',
  linkedin: 'https://www.linkedin.com/in/jordan-tester/',
  github: 'https://github.com/jordantester',
  website: '',
  location: 'Millbrae, California',
  address: '1 Main Street',
  city: 'Millbrae',
  state: 'California',
  zipCode: '94030',
  country: 'United States',
  // The tailored Resume's first company (what an older romva.space sends): not the real current job.
  currentCompany: 'Apple',
  currentTitle: 'Senior Software Engineer',
  authorizedCountries: ['United States'],
  openToRelocation: 'No',
  noticePeriod: '2 weeks',
  gender: 'Male',
  ethnicity: 'South Asian',
  veteranStatus: 'Not a veteran',
  disabilityStatus: 'No',
};

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px system-ui;max-width:720px;margin:24px auto} label{display:block;margin-top:12px} input,select{display:block;margin-top:4px;padding:6px;width:320px} input[type=checkbox],input[type=radio]{display:inline;width:auto} fieldset{margin-top:12px} fieldset label{display:inline;margin-right:16px} button{margin-top:18px;padding:8px 18px} [hidden]{display:none!important}</style>
</head><body>${body}</body></html>`;

const contactFields = `
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="last_name">Last Name *</label><input id="last_name" name="last_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <label for="phone">Phone *</label><input id="phone" name="phone" type="tel" required>`;

const workFields = `
  <label for="resume">Resume/CV *</label><input id="resume" name="resume" type="file" accept=".pdf,.doc,.docx" required>
  <label for="auth">Are you legally authorized to work in the United States? *</label>
  <select id="auth" name="auth" required><option value="">Select...</option><option>Yes</option><option>No</option></select>
  <fieldset><legend>Will you now or in the future require sponsorship for employment visa status? *</legend>
    <label><input type="radio" name="sponsor" value="Yes" required> Yes</label>
    <label><input type="radio" name="sponsor" value="No"> No</label>
  </fieldset>
  <label for="gender">Gender</label>
  <select id="gender" name="gender"><option value="">Select...</option><option>Male</option><option>Female</option><option>Decline to self-identify</option></select>`;

const oneForm = (title, company, action) =>
  page(
    `${title} at ${company}`,
    `<h1>${title}</h1><p>${company}</p>
<form action="${action}" method="post" enctype="multipart/form-data" id="application">
  <h2>Apply for this job</h2>${contactFields}${workFields}
  <button type="submit">Submit Application</button>
</form>`,
  );

const signInPage = (error) =>
  page(
    'Platform Engineer at Initech',
    `<h1>Sign in to apply</h1><p>Initech careers</p>
<form action="/jobs/3/login" method="post">
  ${error ? `<div role="alert" class="error">${error}</div>` : ''}
  <label for="user">Email</label><input id="user" name="user" type="email">
  <label for="pass">Password</label><input id="pass" name="pass" type="password">
  <button type="submit">Sign in</button>
</form>`,
  );

const JOB_PAGES = {
  '/jobs/1': page(
    'Software Engineer at Acme Robotics',
    `<h1>Software Engineer</h1><p>Acme Robotics · Remote</p>
<form action="/jobs/1/submit" method="post" enctype="multipart/form-data" id="application">
  <h2>Apply for this job</h2>${contactFields}
  <label for="linkedin">LinkedIn Profile</label><input id="linkedin" name="linkedin">${workFields}
  <button type="submit">Submit Application</button>
</form>`,
  ),
  '/jobs/2': page(
    'Backend Engineer at Globex',
    `<h1>Backend Engineer</h1><p>Globex · Step 1 of 2</p>
<form action="/jobs/2/step2" method="get" id="application">
  <h2>Your details</h2>${contactFields}
  <button type="submit">Next</button>
</form>`,
  ),
  '/jobs/2/step2': page(
    'Backend Engineer at Globex',
    `<h1>Backend Engineer</h1><p>Globex · Step 2 of 2</p>
<form action="/jobs/2/submit" method="post" enctype="multipart/form-data" id="application">
  <h2>Your application</h2>${workFields}
  <button type="submit">Submit</button>
</form>`,
  ),
  '/jobs/3': signInPage(''),
  '/jobs/4': oneForm('Data Engineer', 'Hooli', '/jobs/4/submit'),
  '/jobs/7': oneForm('Site Reliability Engineer', 'Vandelay', '/jobs/7/submit'),
  '/embed/job_app': oneForm('Security Engineer', 'Umbrella', '/embed/8/submit'),
};

const radios = (name, legend, values = ['Yes', 'No'], required = true) =>
  `<fieldset><legend>${legend}${required ? ' *' : ''}</legend>${values.map((v, i) => `<label><input type="radio" name="${name}" value="${v}"${required && i === 0 ? ' required' : ''}> ${v}</label>`).join('')}</fieldset>`;

/** A remote job's form: time zone, overlap, start date, referral, background, age, communities, salary, consents. */
JOB_PAGES['/jobs/9'] = page(
  'Staff Engineer (Remote) at Nimbus',
  `<h1>Staff Engineer (Remote)</h1><p>Nimbus · Remote, US</p>
<form action="/jobs/9/submit" method="post" enctype="multipart/form-data" id="application">
  <h2>Apply for this job</h2>${contactFields}
  <label for="resume">Resume/CV *</label><input id="resume" name="resume" type="file" required>
  <label for="tz">What time zone are you in? *</label>
  <select id="tz" name="tz" required><option value="">Select...</option><option>Eastern Time</option><option>Central Time</option><option>Pacific Time (US &amp; Canada)</option></select>
  <label for="overlap">How many hours can you overlap with our US team's working day? *</label>
  <select id="overlap" name="overlap" required><option value="">Select...</option><option>Less than 2 hours</option><option>2-4 hours</option><option>4 hours or more</option></select>
  ${radios('wfh', 'Can you work from where you live?')}
  <label for="start">When can you start? *</label><input id="start" name="start" type="date" required>
  ${radios('referred', 'Were you referred by an employee?')}
  <label for="referrer">Referrer's full name</label><input id="referrer" name="referrer">
  ${radios('felony', 'Have you ever been convicted of a felony?')}
  <label for="age">Age range *</label>
  <select id="age" name="age" required><option value="">Select...</option><option>18-29</option><option>30-39</option><option>40-49</option><option>50+</option></select>
  <fieldset><legend>Which of the following communities do you belong to?</legend>
    <label><input type="checkbox" name="communities" value="Parent"> Parent</label>
    <label><input type="checkbox" name="communities" value="Veteran"> Veteran</label>
    <label><input type="checkbox" name="communities" value="Caregiver"> Caregiver</label>
  </fieldset>
  <label for="language">Primary language *</label><input id="language" name="language" required>
  <label for="salary">Desired salary *</label><input id="salary" name="salary" required>
  <label for="cover">Cover letter</label><textarea id="cover" name="cover"></textarea>
  ${radios('ofac', 'Are you a citizen or resident of Cuba, Iran, North Korea, Russia or Syria?')}
  <label><input type="checkbox" name="sms" value="yes"> I agree to receive text messages about my application</label>
  <label><input type="checkbox" name="news" value="yes"> I agree to receive news about future job opportunities</label>
  <button type="submit">Submit Application</button>
</form>`,
);

/** An iCIMS-style site: Apply for this job online → the email (Next) → the password (Sign In) → the form. */
const ICIMS = {
  job: page('Cloud Engineer at Initrode', '<h1>Cloud Engineer</h1><p>Initrode · Remote</p><a class="button" href="/icims/login">Apply for this job online</a>'),
  login: page(
    'Candidate Login — Initrode',
    '<h1>Candidate Login</h1><form action="/icims/login2" method="post"><label for="email">Email Address</label><input type="email" id="email" name="email"><button type="submit">Next</button></form>',
  ),
  password: (email, error = '') =>
    page(
      'Sign In — Initrode',
      `<h1>Sign In</h1>${error ? `<div role="alert" class="error">${error}</div>` : ''}<form action="/icims/signin" method="post"><input type="hidden" name="email" value="${email}"><p>${email}</p><label for="password">Password</label><input type="password" id="password" name="password"><button type="submit">Sign In</button></form>`,
    ),
  form: oneForm('Cloud Engineer', 'Initrode', '/icims/submit'),
};

/** Jobvite (on jobs.jobvite.com): the site's own "How did you hear", a Q&A it answers its own way, a question only it asks. */
JOB_PAGES['/jobvite/11'] = page(
  'Frontend Engineer at Wayne Enterprises',
  `<h1>Frontend Engineer</h1><p>Wayne Enterprises · Jobvite</p>
<form action="/jobvite/11/submit" method="post" enctype="multipart/form-data" id="application">
  <h2>Apply for this job</h2>${contactFields}
  <label for="resume">Resume/CV *</label><input id="resume" name="resume" type="file" required>
  <label for="source">How did you hear about us? *</label><input id="source" name="source" required>
  ${radios('license', 'Do you have a valid driver’s license?')}
  <label for="oncall">Are you comfortable with on-call rotations? *</label>
  <select id="oncall" name="oncall" required><option value="">Select...</option><option>Yes</option><option>No</option></select>
  ${radios('felony', 'Have you ever been convicted of a felony?')}
  <button type="submit">Submit Application</button>
</form>`,
);

/** Taleo (on acme.taleo.net), in Dry run: filled, then left for the person. */
JOB_PAGES['/taleo/12'] = page(
  'QA Engineer at Stark Industries',
  `<h1>QA Engineer</h1><p>Stark Industries · Taleo</p>
<form action="/taleo/12/submit" method="post" enctype="multipart/form-data" id="application">
  <h2>Apply for this job</h2>${contactFields}${workFields}
  ${radios('referred', 'Were you referred by an employee?')}
  <button type="submit">Submit Application</button>
</form>`,
);

// A closed job, as Ashby shows it (Runway, 2026-11-30): no form, an error box. → Expired.
JOB_PAGES['/closed/15'] = page(
  'Sr/Staff Product Manager, Applied AI Products',
  `<h1>Sr/Staff Product Manager, Applied AI Products</h1><nav>Overview · Application</nav>
<div role="alert"><p>Error</p><p>Application submission is unavailable at this time, please try again later.</p></div>
<aside><p>Location</p><p>Remote</p><p>Compensation</p><p>$230K – $280K</p></aside>`,
);
// Current / most recent company (2026-11-30): the Profile's own current job (Airbnb), not the tailored Resume's first (Apple).
JOB_PAGES['/company/17'] = page(
  'Platform Engineer at Initech',
  `<h1>Platform Engineer</h1><form id="application" action="/company/17/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <label for="current_company">Current Company</label><input id="current_company" name="current_company">
  <label for="recent_company">Most Recent Company</label><input id="recent_company" name="recent_company">
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <button type="submit">Submit Application</button>
</form>`,
);
// A school search, as Ashby's Education entry (2026-11-30): type, then pick from the list; the
// Profile's "University of California - Berkeley" (with a dash) finds nothing, as on the real form.
JOB_PAGES['/school/18'] = page(
  'Data Engineer at Hooli',
  `<h1>Data Engineer</h1><form id="application" action="/school/18/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <fieldset><legend>Education</legend>
  <label for="school">School *</label>
  <input id="school" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="school-list" placeholder="Search schools..." autocomplete="off" required>
  <ul id="school-list" role="listbox" hidden></ul>
  <input type="hidden" id="school_value" name="school_value">
  </fieldset>
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <button type="submit">Submit Application</button>
</form>
<script>
const SCHOOLS = ['University of California, Berkeley', 'UC Berkeley Extension', 'Berkeley City College', 'Berkeley College', 'University of California, Davis', 'University of California, Los Angeles'];
const box = document.getElementById('school');
const list = document.getElementById('school-list');
const show = () => {
  const q = box.value.trim().toLowerCase();
  list.innerHTML = '';
  // The search matches whole words in order, as a school search does: "university of california - berkeley" finds nothing.
  // As Ashby's school search: only a short word finds anything ("Berkeley"); a full name finds nothing.
  const hits = q.length < 2 || q.split(/\s+/).length > 2 ? [] : SCHOOLS.filter((s) => s.toLowerCase().replace(/,/g, '').includes(q.replace(/,/g, '')));
  for (const name of hits) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.textContent = name;
    li.addEventListener('mousedown', (e) => { e.preventDefault(); box.value = name; document.getElementById('school_value').value = name; list.hidden = true; box.setAttribute('aria-expanded', 'false'); });
    li.addEventListener('click', () => { box.value = name; document.getElementById('school_value').value = name; list.hidden = true; });
    list.appendChild(li);
  }
  list.hidden = !hits.length;
  box.setAttribute('aria-expanded', String(Boolean(hits.length)));
};
box.addEventListener('input', show);
box.addEventListener('focus', show);
</script>`,
);
// An age group search box, as Ashby's ("Start typing…", 2026-11-30): "30-39" typed finds nothing;
// the list opened as it is shows the groups.
JOB_PAGES['/age/19'] = page(
  'Analyst at Hooli',
  `<h1>Analyst</h1><form id="application" action="/age/19/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <label for="age">Which age group do you belong to?</label>
  <input id="age" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="age-list" placeholder="Start typing..." autocomplete="off">
  <ul id="age-list" role="listbox" hidden></ul>
  <input type="hidden" id="age_value" name="age_value">
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <button type="submit">Submit Application</button>
</form>
<script>
const GROUPS = ['18-24', '25-34', '35-44', '45-54', '55 -64', '65 or older', 'Prefer not to say'];
const box = document.getElementById('age');
const list = document.getElementById('age-list');
const show = () => {
  const q = box.value.trim().toLowerCase();
  list.innerHTML = '';
  const hits = GROUPS.filter((g) => !q || g.toLowerCase().includes(q));
  if (!hits.length) { const li = document.createElement('li'); li.textContent = 'No results'; list.appendChild(li); }
  for (const name of hits) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.textContent = name;
    li.addEventListener('mousedown', (e) => { e.preventDefault(); box.value = name; document.getElementById('age_value').value = name; list.hidden = true; box.setAttribute('aria-expanded', 'false'); });
    li.addEventListener('click', () => { box.value = name; document.getElementById('age_value').value = name; list.hidden = true; });
    list.appendChild(li);
  }
  list.hidden = false;
  box.setAttribute('aria-expanded', 'true');
};
box.addEventListener('input', show);
box.addEventListener('focus', show);
box.addEventListener('click', show);
</script>`,
);
// Location, pre-filled by the site with a guess from the connection ("California, United States",
// 2026-11-30): searched and picked again with the Profile's city.
JOB_PAGES['/place/20'] = page(
  'Planner at Hooli',
  `<h1>Planner</h1><form id="application" action="/place/20/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <label for="place">Location *</label>
  <input id="place" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="place-list" placeholder="Start typing..." autocomplete="off" value="California, United States" required>
  <ul id="place-list" role="listbox" hidden></ul>
  <input type="hidden" id="place_value" name="place_value" value="California, United States">
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <button type="submit">Submit Application</button>
</form>
<script>
const PLACES = ['California, United States', 'Millbrae, California, United States', 'Millbrook, Alabama, United States'];
const box = document.getElementById('place');
const list = document.getElementById('place-list');
const show = () => {
  const q = box.value.trim().toLowerCase();
  list.innerHTML = '';
  const hits = q.length < 2 ? [] : PLACES.filter((p) => p.toLowerCase().includes(q.split(',')[0]));
  for (const name of hits) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.textContent = name;
    li.addEventListener('mousedown', (e) => { e.preventDefault(); box.value = name; document.getElementById('place_value').value = name; list.hidden = true; box.setAttribute('aria-expanded', 'false'); });
    li.addEventListener('click', () => { box.value = name; document.getElementById('place_value').value = name; list.hidden = true; });
    list.appendChild(li);
  }
  list.hidden = !hits.length;
  box.setAttribute('aria-expanded', String(Boolean(hits.length)));
};
box.addEventListener('input', show);
</script>`,
);
// Ashby's "Location — Please confirm the US state you are based" (2026-12-17): a "Start typing…" list of
// "<State>, USA" that searches 150 ms after each key. betaR answers the state and types slowly, so
// "C" already shows "California, USA" (#typed_at_pick keeps what was typed when it was picked).
JOB_PAGES['/state/23'] = page(
  'Designer at Hooli',
  `<h1>Designer</h1><form id="application" action="/state/23/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <div class="ashby-application-form-field-entry"><label for="state" class="ashby-application-form-question-title">Location*</label>
  <p class="ashby-application-form-question-description">Please confirm the US state you are based</p>
  <input id="state" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="state-list" placeholder="Start typing..." autocomplete="off" required>
  <ul id="state-list" role="listbox" hidden></ul></div>
  <input type="hidden" id="state_value" name="state_value"><input type="hidden" id="typed_at_pick">
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <button type="submit">Submit Application</button>
</form>
<script>
const STATES = ['Alabama', 'Arizona', 'California', 'Colorado', 'Connecticut', 'Florida', 'New York', 'North Carolina', 'South Carolina', 'Texas'].map((s) => s + ', USA');
const box = document.getElementById('state');
const list = document.getElementById('state-list');
let timer = 0;
const show = () => {
  const q = box.value.trim().toLowerCase();
  list.innerHTML = '';
  const hits = q ? STATES.filter((s) => s.toLowerCase().includes(q)) : [];
  for (const name of hits) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.textContent = name;
    const pick = () => { document.getElementById('typed_at_pick').value ||= box.value; box.value = name; document.getElementById('state_value').value = name; list.hidden = true; box.setAttribute('aria-expanded', 'false'); };
    li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(); });
    li.addEventListener('click', pick);
    list.appendChild(li);
  }
  list.hidden = !hits.length;
  box.setAttribute('aria-expanded', String(Boolean(hits.length)));
};
box.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(show, 150); });
</script>`,
);
// Greenhouse-style lists where two menus stay open (Verkada, 2026-12-03: the visa sponsorship list read
// the Gender / Veteran menus' Male, Female… as its own choices → Needs you). The visa list names its own
// menu (aria-controls) only once opened, as react-select does.
JOB_PAGES['/stuck/22'] = page(
  'Enterprise Solutions Engineer at Hooli',
  `<h1>Enterprise Solutions Engineer</h1><form id="application" action="/stuck/22/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <div class="select"><div class="select__container"><label for="visa">Will you now or at any point in the future require employer visa sponsorship (e.g., H-1B, TN, O-1)?*</label>
    <div class="select-shell" id="visa-shell"><div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div><div class="select__input-container"><input id="visa" class="select__input" role="combobox" aria-expanded="false" aria-required="true" autocomplete="off"></div></div><div class="select__indicators"><button type="button" aria-label="Toggle flyout">v</button></div></div></div>
    <input type="hidden" id="visa_value" name="visa_value"></div></div>
  <div class="select"><div class="select__container"><label for="gender">Gender</label>
    <div class="select-shell"><div class="select__control"><div class="select__value-container"><div class="select__input-container"><input id="gender" class="select__input" role="combobox" aria-expanded="true" aria-controls="gender-list" autocomplete="off"></div></div></div>
    <div class="select__menu" id="gender-list" role="listbox"><div role="option" class="select__option">Male</div><div role="option" class="select__option">Female</div><div role="option" class="select__option">Decline To Self Identify</div></div></div></div></div>
  <div class="select"><div class="select__container"><label for="veteran">Veteran Status</label>
    <div class="select-shell"><div class="select__control"><div class="select__value-container"><div class="select__input-container"><input id="veteran" class="select__input" role="combobox" aria-expanded="true" aria-controls="veteran-list" autocomplete="off"></div></div></div>
    <div class="select__menu" id="veteran-list" role="listbox"><div role="option" class="select__option">I am not a protected veteran</div><div role="option" class="select__option">I identify as one or more of the classifications of a protected veteran</div><div role="option" class="select__option">I don't wish to answer</div></div></div></div></div>
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <button type="submit">Submit Application</button>
</form>
<script>
// The Gender / Veteran menus never close (as in a window without the focus); a pick shows the choice.
for (const id of ['gender', 'veteran']) {
  const box = document.getElementById(id);
  for (const option of document.querySelectorAll('#' + id + '-list [role=option]')) {
    option.addEventListener('click', () => {
      let shown = box.closest('.select__value-container').querySelector('.select__single-value');
      if (!shown) { shown = document.createElement('div'); shown.className = 'select__single-value'; box.closest('.select__value-container').prepend(shown); }
      shown.textContent = option.textContent;
    });
  }
}
const visa = document.getElementById('visa');
const shell = document.getElementById('visa-shell');
const close = () => { document.getElementById('visa-list')?.remove(); visa.removeAttribute('aria-controls'); visa.setAttribute('aria-expanded', 'false'); };
// As react-select: a mousedown on the box (or the arrow) opens a closed menu and closes an open one.
const toggle = () => (visa.getAttribute('aria-expanded') === 'true' ? close() : open());
const open = () => {
  if (document.getElementById('visa-list')) return;
  visa.setAttribute('aria-expanded', 'true');
  setTimeout(() => {
    if (document.getElementById('visa-list')) return;
    const menu = document.createElement('div');
    menu.className = 'select__menu';
    menu.id = 'visa-list';
    menu.setAttribute('role', 'listbox');
    for (const label of ['Yes', 'No']) {
      const option = document.createElement('div');
      option.setAttribute('role', 'option');
      option.className = 'select__option';
      option.textContent = label;
      option.addEventListener('click', () => {
        const container = shell.querySelector('.select__value-container');
        container.querySelector('.select__placeholder')?.remove();
        let shown = container.querySelector('.select__single-value');
        if (!shown) { shown = document.createElement('div'); shown.className = 'select__single-value'; container.prepend(shown); }
        shown.textContent = label;
        document.getElementById('visa_value').value = label;
        menu.remove();
        visa.removeAttribute('aria-controls');
        visa.setAttribute('aria-expanded', 'false');
      });
      menu.appendChild(option);
    }
    shell.appendChild(menu);
    visa.setAttribute('aria-controls', 'visa-list');
    visa.setAttribute('aria-expanded', 'true');
  }, 150);
};
shell.querySelector('.select__control').addEventListener('mousedown', (e) => { if (!e.target.closest('[aria-label="Toggle flyout"]')) toggle(); });
shell.querySelector('[aria-label="Toggle flyout"]').addEventListener('mousedown', (e) => { e.stopPropagation(); toggle(); });
visa.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') open(); if (e.key === 'Escape') close(); });
</script>`,
);
// altv's cases (betaR 2.5.0): a site that read the Resume and put in another company and email, a
// cover letter editor under a toolbar, a photo box, a pasted Resume, a Work Experience entry with its
// dates, a country list without the United States, and a question only ChatGPT answers.
JOB_PAGES['/altv/21'] = page(
  'Backend Engineer at Globex',
  `<h1>Backend Engineer</h1><form id="application" action="/altv/21/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" value="j.tester@oldmail.com" required>
  <label for="current_company">Current Company</label><input id="current_company" name="current_company" value="Apple">
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <label for="photo">Profile Photo</label><input id="photo" name="photo" type="file" accept="image/*">
  <div class="field"><label id="cl_label">Cover Letter</label>
    <div role="toolbar" class="toolbar"><button type="button">B</button><button type="button">I</button><button type="button">U</button></div>
    <div id="cover_editor" contenteditable="true" aria-labelledby="cl_label" style="min-height:80px;border:1px solid #999;padding:6px"></div></div>
  <label for="resume_text">Paste your resume</label><textarea id="resume_text" name="resume_text" rows="4"></textarea>
  <h3>Work Experience 1</h3>
  <label for="wx_title">Job Title</label><input id="wx_title" name="wx_title">
  <label for="wx_company">Company</label><input id="wx_company" name="wx_company">
  <label for="wx_month">Start date month</label><select id="wx_month" name="wx_month"><option value="">Select…</option>${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m) => `<option>${m}</option>`).join('')}</select>
  <label for="wx_year">Start date year</label><input id="wx_year" name="wx_year">
  <label for="citizenship">Country of citizenship</label><select id="citizenship" name="citizenship"><option value="">Select…</option><option>Canada</option><option>Mexico</option><option>Other</option></select>
  <label for="citizenship_other">If other, please specify</label><input id="citizenship_other" name="citizenship_other">
  <label for="why">Why do you want to join Globex? *</label><textarea id="why" name="why" required></textarea>
  <button type="submit">Submit Application</button>
</form>`,
);
// An upload with no file box until its button is pressed ("My Computer"), as altv's Alt+R handles.
JOB_PAGES['/upload/22'] = page(
  'Data Analyst at Globex',
  `<h1>Data Analyst</h1><form id="application" action="/upload/22/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <h3>Resume</h3><div id="picker"><button type="button" id="mycomputer">My Computer</button> <button type="button">Google Drive</button></div><p id="picked"></p>
  <script>document.getElementById('mycomputer').addEventListener('click', () => { const input = document.createElement('input'); input.type = 'file'; input.style.display = 'none'; input.addEventListener('change', () => { document.getElementById('picked').textContent = 'Attached: ' + input.files[0].name; }); document.body.appendChild(input); input.click(); });</script>
  <button type="submit">Submit Application</button>
</form>`,
);
// The user's screenshot (2026-12-02): the Education lists are drawn again once the Resume is attached
// (new boxes: betaR's marks gone, "the field is gone from the page"), an SMS consent that names the
// phone in a Yes / No list, and a required "Race and Ethnicity" list whose Asian choice is worded its own way.
const options = (list) => `<option value="">Select…</option>${list.map((item) => `<option>${item}</option>`).join('')}`;
const EDUCATION = `<label for="school">School *</label><select id="school" name="school" required>${options(['Stanford University', 'University of California - Berkeley', 'University of Michigan'])}</select>
  <label for="degree">Degree *</label><select id="degree" name="degree" required>${options(["Associate's Degree", "Bachelor's Degree", "Master's Degree"])}</select>
  <label for="discipline">Discipline *</label><select id="discipline" name="discipline" required>${options(['Biology', 'Computer Science', 'Science'])}</select>`;
JOB_PAGES['/redraw/23'] = page(
  'Platform Engineer at Globex',
  `<h1>Platform Engineer</h1><form id="application" action="/redraw/23/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="resume">Resume *</label><input id="resume" name="resume" type="file" required>
  <h3>Education</h3><div id="education">${EDUCATION}</div>
  <!-- Greenhouse's "Employment" block (the user's screenshot, 2026-12-02): no number in its heading. -->
  <h3>Employment</h3>
  <label for="emp_company">Company name *</label><input id="emp_company" name="emp_company" required>
  <label for="emp_title">Title *</label><input id="emp_title" name="emp_title" required>
  <label for="emp_start_month">Start date month *</label><select id="emp_start_month" name="emp_start_month" required>${options(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])}</select>
  <label for="emp_start_year">Start date year *</label><input id="emp_start_year" name="emp_start_year" required>
  <label for="emp_end_month">End date month</label><select id="emp_end_month" name="emp_end_month">${options(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])}</select>
  <label for="emp_end_year">End date year</label><input id="emp_end_year" name="emp_end_year">
  <div class="checkbox"><input type="checkbox" id="emp_current" name="emp_current"><label for="emp_current">Current role</label></div>
  <label for="sms">By selecting YES, I consent to receive recruiting SMS messages at the phone number provided. Message and data rates may apply. *</label>
  <select id="sms" name="sms" required>${options(['Yes', 'No'])}</select>
  <h3>Voluntary Self-Identification</h3>
  <label for="race">Race and Ethnicity *</label><select id="race" name="race" required>${options(['Hispanic or Latino', 'White (Not Hispanic or Latino)', 'Black or African American (Not Hispanic or Latino)', 'Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino)', 'Asian (Not Hispanic or Latino)', 'American Indian or Alaska Native (Not Hispanic or Latino)', 'Two or More Races (Not Hispanic or Latino)', 'Decline To Self Identify'])}</select>
  <!-- The user's flow (2026-12-02): "Hispanic/Latino?" No → the race list → Asian → which Asian group. -->
  <label for="hispanic">Are you Hispanic/Latino?</label><select id="hispanic" name="hispanic">${options(['Yes', 'No', 'Decline To Self Identify'])}</select>
  <div id="race2_box"></div><div id="asian_box"></div>
  <!-- The user's screenshot (2026-12-02): a Yes / No list that shows the choice a second late, and says
       "This field is required" when left while empty (kept until it is checked again on the next leave). -->
  <div class="field"><label for="auth">Are you legally authorized to work in the US? *</label>
  <input id="auth" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="auth-list" autocomplete="off" readonly required>
  <ul id="auth-list" role="listbox" hidden><li role="option">Yes</li><li role="option">No</li></ul>
  <div class="error" id="auth-error"></div></div>
  <button type="submit">Submit Application</button>
  <script>
    (() => {
      const box = document.getElementById('auth');
      const list = document.getElementById('auth-list');
      const open = () => { list.hidden = false; box.setAttribute('aria-expanded', 'true'); };
      box.addEventListener('focus', open);
      box.addEventListener('click', open);
      box.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') open(); });
      for (const li of list.querySelectorAll('li')) {
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          list.hidden = true;
          box.setAttribute('aria-expanded', 'false');
          setTimeout(() => { box.value = li.textContent; }, 1000);
        });
      }
      box.addEventListener('blur', () => {
        list.hidden = true;
        const empty = !box.value;
        box.setAttribute('aria-invalid', empty ? 'true' : 'false');
        document.getElementById('auth-error').textContent = empty ? 'This field is required.' : '';
      });
    })();
    document.getElementById('hispanic').addEventListener('change', (event) => {
      document.getElementById('race2_box').innerHTML = event.target.value === 'No'
        ? '<label for="race2">Please identify your race</label><select id="race2" name="race2">${options(['White', 'Black or African American', 'Asian', 'Native Hawaiian or Other Pacific Islander', 'Two or More Races', 'Decline To Self Identify']).replace(/'/g, "\\'")}</select>'
        : '';
    });
    document.getElementById('race2_box').addEventListener('change', (event) => {
      if (event.target.id !== 'race2') return;
      document.getElementById('asian_box').innerHTML = event.target.value === 'Asian'
        ? '<label for="asian_group">What is your specific ethnicity?</label><select id="asian_group" name="asian_group">${options(['East Asian', 'South Asian', 'Southeast Asian', 'Decline To Self Identify']).replace(/'/g, "\\'")}</select>'
        : '';
    });
    // As a site that reads the Resume: the Education boxes are drawn again (new elements) a moment after it is attached.
    document.getElementById('resume').addEventListener('change', () => setTimeout(() => {
      document.getElementById('education').innerHTML = ${JSON.stringify(EDUCATION)};
      document.body.dataset.redrawn = 'yes';
    }, 700));
    // And once more right after a School is picked (the boxes betaR found before are gone; the School stays).
    document.getElementById('education').addEventListener('change', (event) => {
      if (event.target.id !== 'school' || document.body.dataset.schoolRedrawn) return;
      document.body.dataset.schoolRedrawn = 'yes';
      const school = event.target.value;
      setTimeout(() => {
        document.getElementById('education').innerHTML = ${JSON.stringify(EDUCATION)};
        document.getElementById('school').value = school;
      }, 20);
    });
  </script>
</form>`,
);
// The user's screenshots (2026-12-02): Dropbox's upload box worded only "Upload File (PDF, Word or Text)" under
// "Your CV or Résumé"; a ZIP code in 5 one-character boxes; Zuora's GDPR consent boxes; Greenhouse's
// Employment boxes by their ids (company-name-0 …, current-role-0_1).
JOB_PAGES['/zuora/24'] = page(
  'Solutions Engineer at Zuora',
  `<h1>Solutions Engineer</h1><form id="application" action="/zuora/24/submit" method="post">
  <h3>Your CV or Résumé</h3><p>Please upload your CV / Résumé as a Word or PDF document.</p>
  <label for="upload">Upload File (PDF, Word or Text) *</label><input id="upload" name="upload" type="file" required>
  <div class="field"><label id="zip_label">ZIP Code</label>
    <div class="code" aria-labelledby="zip_label">${[0, 1, 2, 3, 4].map((i) => `<input id="zip${i}" maxlength="1" inputmode="numeric" style="width:40px" aria-labelledby="zip_label">`).join('')}</div></div>
  <div class="employment">
    <label for="company-name-0">Company name *</label><input id="company-name-0" required>
    <label for="title-0">Title *</label><input id="title-0" required>
    <label for="start-date-month-0">Start date month *</label><select id="start-date-month-0" required>${options(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])}</select>
    <label for="start-date-year-0">Start date year *</label><input id="start-date-year-0" required>
    <div class="checkbox__input"><input type="checkbox" id="current-role-0_1" name="current-role-0" value="1"><label for="current-role-0_1">Current role</label></div>
  </div>
  <div class="checkbox__input"><input type="checkbox" id="gdpr_retention_consent_given_1" name="gdpr_retention_consent_given" value="1"><label for="gdpr_retention_consent_given_1">By checking this box, I agree to allow Zuora to retain my data for future opportunities for employment for up to 365 days after the conclusion of consideration of my current application for employment.</label></div>
  <div class="checkbox__input"><input type="checkbox" id="gdpr_demographic_data_consent_given_1" name="gdpr_demographic_data_consent_given" value="1" required><label for="gdpr_demographic_data_consent_given_1">By checking this box, I consent to Zuora collecting, storing, and processing my responses to the demographic data surveys above. *</label></div>
  <button type="submit">Submit Application</button>
</form>`,
);
// Skillsoft (the user, 2026-12-02): plain lists with no "Select…" choice show their first choice before
// anyone picks (Gender "Decline To Self Identify", "current employee?" Yes): not an answer. And a list that
// shows an answer when betaR reads the page, then is emptied by the page (the rows said "Already filled"
// over "Select…"): filled from the Profile after all.
const plain = (list) => list.map((item, i) => `<option value="${list.length - i}">${item}</option>`).join('');
JOB_PAGES['/skillsoft/25'] = page(
  'Solutions Partner at Skillsoft',
  `<h1>Solutions Partner</h1><form id="application" action="/skillsoft/25/submit" method="post">
  <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
  <label for="employee">Are you a current employee Skillsoft? *</label><select id="employee" name="employee" required>${plain(['Yes', 'No'])}</select>
  <label for="before">Have you previously worked at Skillsoft as an employee, intern, or contractor? *</label><select id="before" name="before" required>${plain(['Yes', 'No'])}</select>
  <label for="veteran_status">Veteran Status</label><select id="veteran_status" name="veteran_status">${plain(["I don't wish to answer", 'I identify as one or more of the classifications of a protected veteran', 'I am not a protected veteran'])}</select>
  <label for="gender">Gender</label><select id="gender" name="gender">${plain(['Decline To Self Identify', 'Female', 'Male'])}</select>
  <label for="hispanic">Are you Hispanic/Latino?</label><select id="hispanic" name="hispanic"><option value="">Select…</option><option>Yes</option><option selected>No</option><option>Decline To Self Identify</option></select>
  <!-- Lists whose choices appear only once opened (the user, 2026-12-02: the work question got a country). -->
  <div class="field"><label id="lazy_auth_label">Are you legally authorized to work in the country where this position is located, without the need for employer-sponsored work authorization? *</label>
  <input id="lazy_auth" class="lazy" data-choices="Yes|No" role="combobox" aria-labelledby="lazy_auth_label" aria-expanded="false" aria-controls="lazy_auth-list" autocomplete="off" readonly required placeholder="Select...">
  <ul id="lazy_auth-list" role="listbox" hidden></ul></div>
  <div class="field"><label id="lazy_region_label">Which country are you currently based in? *</label>
  <input id="lazy_region" class="lazy" data-choices="Europe|Asia|North America|South America|Africa|Oceania" role="combobox" aria-labelledby="lazy_region_label" aria-expanded="false" aria-controls="lazy_region-list" autocomplete="off" readonly required placeholder="Select...">
  <ul id="lazy_region-list" role="listbox" hidden></ul></div>
  <!-- Muck Rack (the user, 2026-12-02): the only choice shows, yet "This field is required" stays until it is picked. -->
  <div class="field"><label id="gdpr_ack_label">GDPR Acknowledgement: *</label>
  <input id="gdpr_ack" class="lazy" data-choices="I acknowledge/accept" role="combobox" aria-labelledby="gdpr_ack_label" aria-expanded="false" aria-controls="gdpr_ack-list" aria-invalid="true" autocomplete="off" readonly required value="I acknowledge/accept">
  <ul id="gdpr_ack-list" role="listbox" hidden></ul>
  <div class="error" id="gdpr_ack-error">This field is required.</div></div>
  <button type="submit">Submit Application</button>
</form>
<script>
  // Its error goes only when the choice is picked.
  document.getElementById('gdpr_ack').addEventListener('change', (event) => {
    event.target.setAttribute('aria-invalid', 'false');
    document.getElementById('gdpr_ack-error').textContent = '';
    window.__gdprPicked = true;
  });
  for (const box of document.querySelectorAll('input.lazy')) {
    const list = document.getElementById(box.id + '-list');
    const open = () => {
      if (!list.children.length) list.innerHTML = box.dataset.choices.split('|').map((choice) => '<li role="option">' + choice + '</li>').join('');
      for (const li of list.querySelectorAll('li')) li.onmousedown = (e) => { e.preventDefault(); box.value = li.textContent; list.hidden = true; box.setAttribute('aria-expanded', 'false'); box.dispatchEvent(new Event('change', { bubbles: true })); };
      list.hidden = false;
      box.setAttribute('aria-expanded', 'true');
    };
    box.addEventListener('focus', open);
    box.addEventListener('click', open);
    box.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') open(); if (e.key === 'Escape') { list.hidden = true; box.setAttribute('aria-expanded', 'false'); } });
    box.addEventListener('blur', () => { list.hidden = true; box.setAttribute('aria-expanded', 'false'); });
  }
</script>
<script>
  // The page empties Hispanic/Latino well after the first answer goes in (it draws its survey again), when
  // betaR's own passes (and altv's) are over.
  let reset = false;
  document.getElementById('application').addEventListener('change', (event) => {
    if (reset || event.target.id === 'hispanic') return;
    reset = true;
    setTimeout(() => { document.getElementById('hispanic').selectedIndex = 0; window.__emptied = true; }, Number(window.__emptyAfter || 12000));
  });
</script>`,
);
// JFrog (the user, 2026-12-02: "you don't get any field"): its own form sent to Greenhouse, "?gh_jid=…" in the
// address (betaR took the page for a Greenhouse embed and read nothing); the phone a number box; the EEO lists
// drawn by select2 (a hidden <select> + a box labelled by the choice it shows).
const select2 = (name, label, list) => `<div class="form-group"><label for="${name}">${label}</label>
  <select class="form-control select2-hidden-accessible" name="${name}" id="${name}" tabindex="-1" aria-hidden="true" style="position:absolute;width:1px;height:1px;clip:rect(0 0 0 0);overflow:hidden;border:0;padding:0"><option value="">Please select</option>${list.map((item, i) => `<option value="${i + 1}">${item}</option>`).join('')}</select>
  <span class="select2 select2-container"><span class="selection"><span class="select2-selection" role="combobox" tabindex="0" aria-haspopup="true" aria-expanded="false" aria-labelledby="select2-${name}-container"><span class="select2-selection__rendered" id="select2-${name}-container" role="textbox" aria-readonly="true">Please select</span></span></span></span></div>`;
JOB_PAGES['/jfrog/26'] = page(
  'Professional Services DevOps Architect at JFrog',
  `<h1>Professional Services DevOps Architect</h1><form id="job-form-2" class="job-form-2" action="/jfrog/26/submit" method="post" novalidate>
  <label for="first_name">First Name*</label><input name="first_name" placeholder="Enter your first name" type="text" required>
  <label for="email">Email*</label><input name="email" placeholder="Enter your email" type="email" required>
  <label for="phone">Phone*</label><input name="phone" placeholder="Your phone number" type="number" required>
  <label for="job_resume">Upload your CV</label><input type="file" id="job_resume" name="resume" required style="display:none">
  ${select2('race', 'race', ['Decline To Self Identify', 'White', 'Asian'])}
  ${select2('gender', 'gender', ['Decline To Self Identify', 'Female', 'Male'])}
  <button type="submit">Submit</button>
</form>
<script>
  // select2 draws the chosen choice in its box when the list changes.
  for (const select of document.querySelectorAll('select.select2-hidden-accessible')) {
    select.addEventListener('change', () => { document.getElementById('select2-' + select.id + '-container').textContent = select.selectedOptions[0].textContent; });
  }
</script>`,
);
// Sent, as Ashby says it (Juniper Square, 2026-11-30): the company's name in the middle. → Applied.
JOB_PAGES['/sent/16'] = page(
  'Customer Success Manager, Mid-Market',
  `<h1>Customer Success Manager, Mid-Market</h1><nav>Overview · Application</nav>
<div role="status"><p>Success</p><p>Your application to Juniper Square was successfully submitted. We will be in touch if there's a fit.</p></div>`,
);

/** The Profile as romva.space's GET /api/profiles/:id has it (the Defaults tab's Personal info). */
const PROFILE_DETAIL = {
  id: 'prof-1',
  profile: {
    firstName: 'Jordan',
    lastName: 'Tester',
    hasPreferredName: false,
    preferredFirstName: '',
    email: APPLICANT.email,
    phone: APPLICANT.phone,
    addressLine: APPLICANT.address,
    // The Profile's own work history: Airbnb is the current job ("Current / Most Recent Company").
    // With their dates (betaR 2.5.0: a Work Experience entry's start / end month and year).
    workExperience: [
      { company: 'Airbnb', title: 'Senior Software Engineer', location: 'San Francisco, CA', startDate: '2021-04-01', endDate: null },
      { company: 'PayPal', title: 'Software Engineer', location: 'San Jose, CA', startDate: '2017-06-01', endDate: '2021-03-01' },
    ],
    // The Profile's own education (Edit Profile → Education): none here, so the built-in defaults are
    // used (Berkeley); test/greenhouse.mjs sets PROFILE_EDUCATION on the fake (fake.profile.education).
    education: [],
    // For "Which age group do you belong to?": 34 on 2026-11-30 → "25-34".
    dateOfBirth: '1992-03-15',
    city: APPLICANT.city,
    state: APPLICANT.state,
    zipCode: APPLICANT.zipCode,
    country: APPLICANT.country,
    location: APPLICANT.location,
    linkedinUrl: APPLICANT.linkedin,
    githubUrl: APPLICANT.github,
    portfolioUrl: '',
  },
};

/** Version 1 of the shared answers, as another bidder saved it: the switches, Jobvite's own answers. */
const FIRST_DEFAULTS = {
  schema: 1,
  // betaR 2.6.0: Study is on unless switched off; here it is switched off everywhere but Jobvite.
  studyDefault: 'on',
  personal: {},
  allSites: {},
  qa: [],
  sites: {
    other: { autoSubmit: 'on', study: false, answers: {} },
    workday: { autoSubmit: 'dry', study: false, answers: {} },
    jobvite: {
      autoSubmit: 'on',
      study: true, // Study: the questions met on Jobvite's forms are kept (learned)
      answers: { 'questions.howDidYouHear': 'Company website', 'qa.driversLicense': 'Yes' },
      qa: [{ id: 'u-jv1', question: 'Are you comfortable with on-call rotations?', answer: 'Yes' }],
    },
    taleo: { autoSubmit: 'dry', study: false, answers: {} },
  },
};

const THANKS = page('Application submitted', '<h1>Thank you for applying!</h1><p>Your application has been submitted. We will be in touch.</p>');

const CODE_PAGE = page(
  'Verify your application',
  `<h1>Almost done</h1><p>Please enter the 8-character security code we sent to your email to verify your application.</p>
<form action="/jobs/7/code" method="post"><label for="security_code">Security code</label><input id="security_code" name="security_code" maxlength="8"><button type="submit">Submit</button></form>`,
);

const COMPANY_FRAME_PAGE = (base) =>
  page('Careers at Umbrella', `<h1>Careers at Umbrella</h1><p>Security Engineer</p><iframe src="${base}/embed/job_app?for=umbrella&token=8" width="760" height="1100" style="border:0"></iframe>`);

// ---------------------------------------------------------------- a Workday-style site
const WD_STEPS = ['My Information', 'My Experience', 'Application Questions', 'Voluntary Disclosures', 'Review'];

/** Workday's buttons sit under a transparent "click_filter" that takes the click. */
const wdButton = (id, text, onclick) =>
  `<div style="position:relative;display:inline-block;margin-top:18px"><button type="button" data-automation-id="${id}" style="margin:0">${text}</button><div data-automation-id="click_filter" role="button" aria-label="${text}" style="position:absolute;inset:0;cursor:pointer" onclick="${onclick}"></div></div>`;

function wdPage(tenant, company, title, body) {
  return page(`${title} — ${company} Careers`, `<div data-automation-id="wdHeader"><b>${company}</b> careers</div>${body}`);
}

function wdJob(tenant, company) {
  return wdPage(
    tenant,
    company,
    'Senior Engineer',
    `<h1>Senior Engineer</h1><p>${company} · Remote, US</p><p>Build things.</p>
<a href="#" role="button" data-automation-id="adventureButton" onclick="document.getElementById('choices').hidden=false;return false;">Apply</a>
<div id="choices" hidden data-automation-id="applyAdventurePage" style="margin-top:12px">
  <a role="button" data-automation-id="autofillWithResume" href="/wd/${tenant}/resume">Autofill with Resume</a> ·
  <a role="button" data-automation-id="applyManually" href="/wd/${tenant}/login">Apply Manually</a>
</div>`,
  );
}

function wdAccount(tenant, company, kind) {
  const post = (path) =>
    `(async()=>{const e=document.querySelector('[data-automation-id=email]').value,p=document.querySelector('[data-automation-id=password]').value;` +
    (kind === 'create'
      ? `const v=document.querySelector('[data-automation-id=verifyPassword]').value,a=document.querySelector('[data-automation-id=createAccountCheckbox]').checked;const err=document.getElementById('err');if(!e||!p||p!==v||!a){err.textContent='Fill in every field and agree to the terms.';err.hidden=false;return;}`
      : `const err=document.getElementById('err');`) +
    `const r=await fetch('${path}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:e,password:p})});const d=await r.json();if(r.ok){location.href='/wd/${tenant}/apply/1';}else{err.textContent=d.error;err.hidden=false;}})()`;
  return kind === 'create'
    ? wdPage(
        tenant,
        company,
        'Create Account',
        `<div data-automation-id="createAccountPage"><h2>Create Account</h2>
<div id="err" role="alert" data-automation-id="errorMessage" hidden></div>
<label for="email">Email Address*</label><input type="email" id="email" data-automation-id="email">
<label for="password">Password*</label><input type="password" id="password" data-automation-id="password">
<label for="verifyPassword">Verify New Password*</label><input type="password" id="verifyPassword" data-automation-id="verifyPassword">
<label><input type="checkbox" data-automation-id="createAccountCheckbox"> Yes, I have read and consent to the terms and conditions</label>
${wdButton('createAccountSubmitButton', 'Create Account', post(`/wd/${tenant}/create`))}
<p>Already have an account? <button type="button" data-automation-id="signInLink" onclick="location.href='/wd/${tenant}/signin'">Sign In</button></p></div>`,
      )
    : wdPage(
        tenant,
        company,
        'Sign In',
        `<div data-automation-id="signInPage"><h2>Sign In</h2>
<div id="err" role="alert" data-automation-id="errorMessage" hidden></div>
<label for="email">Email Address*</label><input type="email" id="email" data-automation-id="email">
<label for="password">Password*</label><input type="password" id="password" data-automation-id="password">
${wdButton('signInSubmitButton', 'Sign In', post(`/wd/${tenant}/signin`))}
<p>Don't have an account? <button type="button" data-automation-id="createAccountLink" onclick="location.href='/wd/${tenant}/login'">Create Account</button></p></div>`,
      );
}

function wdStep(tenant, company, n) {
  const progress = `<div data-automation-id="progressBar"><div data-automation-id="progressBarActiveStep"><label>current step ${n} of 5</label><label>${WD_STEPS[n - 1]}</label></div></div>`;
  const next = (text) => `<button type="submit" data-automation-id="pageFooterNextButton">${text}</button>`;
  const bodies = {
    1: `<label for="source">How Did You Hear About Us?*</label><select id="source" name="source" required><option value="">Select One</option><option>Indeed</option><option>LinkedIn</option><option>Company Career Site</option><option>Other</option></select>
<fieldset><legend>Have you previously worked for ${company}?*</legend><label><input type="radio" name="previous" value="Yes" required> Yes</label><label><input type="radio" name="previous" value="No"> No</label></fieldset>
<label for="legalNameSection_firstName">First Name*</label><input id="legalNameSection_firstName" name="first" required>
<label for="legalNameSection_lastName">Last Name*</label><input id="legalNameSection_lastName" name="last" required>
<label for="addressSection_addressLine1">Address Line 1*</label><input id="addressSection_addressLine1" name="address" required>
<label for="addressSection_city">City*</label><input id="addressSection_city" name="city" required>
<label for="addressSection_countryRegion">State*</label><select id="addressSection_countryRegion" name="state" required><option value="">Select One</option><option>Arizona</option><option>California</option><option>New York</option><option>Texas</option></select>
<label for="addressSection_postalCode">Postal Code*</label><input id="addressSection_postalCode" name="zip" required>
<label for="phone-number">Phone Number*</label><input id="phone-number" name="phone" type="tel" required>
${next('Save and Continue')}`,
    2: `<label for="resumeUpload">Resume/CV*</label><input id="resumeUpload" name="resume" type="file" required data-automation-id="file-upload-input-ref">
<label for="linkedInAccount">LinkedIn</label><input id="linkedInAccount" name="linkedin">
${next('Save and Continue')}`,
    3: `<label for="q1">Are you legally authorized to work in the United States?*</label><select id="q1" name="authorized" required><option value="">Select One</option><option>Yes</option><option>No</option></select>
<label for="q2">Will you now or in the future require sponsorship for employment visa status?*</label><select id="q2" name="sponsorship" required><option value="">Select One</option><option>Yes</option><option>No</option></select>
${next('Save and Continue')}`,
    4: `<label for="gender">Gender</label><select id="gender" name="gender"><option value="">Select One</option><option>Male</option><option>Female</option><option>I do not wish to self-identify</option></select>
<label for="ethnicity">Ethnicity</label><select id="ethnicity" name="ethnicity"><option value="">Select One</option><option>Asian (United States of America)</option><option>White (United States of America)</option><option>Black or African American (United States of America)</option><option>I do not wish to answer</option></select>
<label for="veteran">Veteran Status</label><select id="veteran" name="veteran"><option value="">Select One</option><option>I am not a protected veteran</option><option>I identify as one or more of the classifications of protected veteran</option><option>I do not wish to self-identify</option></select>
<label><input type="checkbox" name="terms" value="yes" required> I have read and consent to the terms and conditions*</label>
${next('Save and Continue')}`,
    5: `<p>Review your application, then submit it.</p>${next('Submit')}`,
  };
  const multipart = n === 2 ? ' enctype="multipart/form-data"' : '';
  return wdPage(tenant, company, WD_STEPS[n - 1], `${progress}<h2>${WD_STEPS[n - 1]}</h2><form action="/wd/${tenant}/apply/${n}" method="post"${multipart}>${bodies[n]}</form>`);
}

/**
 * JobDiva's Quick Apply (No Account) form (www1.jobdiva.com/portal, Akraya, the user 2026-12-10): the phone
 * box has its own flag + "+1" in front of it, and a styled tick box at the end ("By proceeding, you
 * acknowledge and consent to … collecting and processing your personal data …") must be ticked. Used by
 * test/jobdiva.mjs.
 *
 * The page opens as the job post (the user, 2026-12-16): "Apply Now" opens a pop-up "How would you like
 * to apply?" with Sign Into My Account / Create an Account + Apply / Quick Apply (No Account) / Cancel.
 * Only Quick Apply shows the form; the other two write window.__jdWrong.
 */
export const JOBDIVA_PAGE = page(
  'Senior Data Scientist - Akraya',
  `<header><a href="#">Search Jobs</a> <a href="#" onclick="window.__jdWrong='header sign in'">Sign In</a> <a href="#">Register With Us</a></header>
<h1>Senior Data Scientist, Product Analytics and Partnerships : 26-03616</h1>
<p>Herndon, VA · Remote · Contract</p>
<button id="jd-apply" type="button" class="btn btn-primary"><span>✓</span> Apply Now</button>
<h2>Job Description</h2><p>Architect, build and provision cloud infrastructure.</p>
<div id="jd-choose" class="modal" role="dialog" hidden><p><b>You're almost there!</b><br>How would you like to apply?</p>
  <button type="button" class="btn" onclick="window.__jdWrong='Sign Into My Account'">Sign Into My Account</button>
  <button type="button" class="btn" onclick="window.__jdWrong='Create an Account + Apply'">Create an Account + Apply</button>
  <button type="button" class="btn" id="jd-quick">Quick Apply (No Account)</button>
  <button type="button" class="btn" onclick="document.getElementById('jd-choose').hidden=true">Cancel</button>
</div>
<template id="jd-form">
<h2>My Application</h2>
<style>.tel{display:flex;align-items:center;gap:8px;border:1px solid #888;width:420px;padding:2px 6px}.tel input{border:0;margin:0}.cc{display:flex;gap:4px;align-items:center;cursor:pointer}.box{display:flex;gap:10px;margin-top:18px;max-width:600px}.box input{position:absolute;opacity:0;width:1px;height:1px}.mark{width:18px;height:18px;border:2px solid #e8623a;flex:none}.box input:checked+.mark{background:#e8623a}</style>
<form action="/jobdiva/14/submit" method="post">
  <label for="jd-first">First Name *</label><input id="jd-first" name="first" required>
  <label for="jd-last">Last Name *</label><input id="jd-last" name="last" required>
  <label for="jd-email">Email *</label><input id="jd-email" name="email" type="email" required>
  <div class="field"><label for="jd-phone">Phone</label>
    <div class="tel"><div class="cc" role="button" aria-haspopup="listbox"><span class="fi">🇺🇸</span><span>˅</span><span class="dial">+1</span></div><input id="jd-phone" name="phone" type="tel" placeholder="(201) 555-0123"></div>
  </div>
  <label class="box"><input id="jd-consent" type="checkbox" name="consent" required><span class="mark"></span><span>By proceeding, you acknowledge and consent to Akraya Inc. collecting and processing your personal data solely for recruitment purposes. We are committed to protecting your information and handle it securely in full compliance with privacy laws. <a href="#">Read More</a></span></label>
  <label for="jd-resume">Upload Your Resume *</label><input id="jd-resume" name="resume" type="file" required>
  <button type="button">Cancel</button> <button type="submit">Submit Application</button>
</form>
</template>
<script>
document.getElementById('jd-apply').addEventListener('click', () => { document.getElementById('jd-choose').hidden = false; });
document.getElementById('jd-quick').addEventListener('click', () => {
  document.getElementById('jd-choose').hidden = true;
  document.getElementById('jd-apply').hidden = true;
  document.body.appendChild(document.getElementById('jd-form').content.cloneNode(true));
  window.__jdQuick = (window.__jdQuick || 0) + 1;
});
</script>`,
);

/**
 * Dayforce's Personal Information step (jobs.dayforcehcm.com), built like the real one with Ant
 * Design 5 selects (loaded from unpkg: this page needs the internet). Its lists open on mousedown,
 * draw only the rows in view, and keep a hidden role=listbox of values. Used by test/dayforce.mjs.
 */
const DAYFORCE_COUNTRIES = (() => {
  const names = ['Afghanistan', 'Albania', 'Algeria', 'Argentina', 'Australia', 'Austria', 'Bangladesh', 'Belgium', 'Brazil', 'Canada', 'Chile', 'China', 'Colombia', 'Denmark', 'Egypt', 'Finland', 'France', 'Germany', 'Greece', 'India', 'Indonesia', 'Ireland', 'Israel', 'Italy', 'Japan', 'Kenya', 'Mexico', 'Netherlands', 'New Zealand', 'Nigeria', 'Norway', 'Pakistan', 'Peru', 'Philippines', 'Poland', 'Portugal', 'Romania', 'Singapore', 'South Africa', 'Spain', 'Sweden', 'Switzerland', 'Thailand', 'Turkey', 'Ukraine', 'United Arab Emirates', 'United Kingdom', 'United States Minor Outlying Islands', 'United States of America', 'Uruguay', 'Venezuela', 'Vietnam', 'Zambia', 'Zimbabwe'];
  for (let i = 0; i < 180; i += 1) names.push(`Territory ${String(i).padStart(3, '0')}`);
  return names.sort();
})();
const DAYFORCE_STATES = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming'];
export const DAYFORCE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Machine Learning Engineer - Central Insurance</title>
<script src="https://unpkg.com/react@18.3.1/umd/react.production.min.js"></script>
<script src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js"></script>
<script src="https://unpkg.com/dayjs@1.11.13/dayjs.min.js"></script>
<script src="https://unpkg.com/antd@5.21.6/dist/antd.min.js"></script>
<style>body{font:14px system-ui;margin:24px} .row{display:grid;grid-template-columns:1fr 1fr;gap:0 24px;max-width:1100px}</style>
</head><body><h1>Machine Learning Engineer</h1><p>Central Insurance</p><div id="root"></div>
<script>
const h = React.createElement;
const { Form, Input, Select, Button } = antd;
const list = (names, start) => names.map((label, i) => ({ value: start + i, label }));
const DIAL = [{ value: 'CA', label: 'ca +1' }, { value: 'US', label: 'us +1' }, { value: 'GB', label: 'gb +44' }, { value: 'IN', label: 'in +91' }, { value: 'MX', label: 'mx +52' }];
const phone = (id, label, required, code) =>
  h(Form.Item, { label, required },
    h('div', { style: { display: 'flex', gap: 4 } },
      h(Select, { id: id + 'Code', style: { width: 110 }, options: DIAL, defaultValue: code }),
      h(Input, { id: id, name: id, type: 'tel' })));
function App() {
  const [sent, setSent] = React.useState(false);
  if (sent) return h('h2', null, 'Thank you for applying');
  return h(Form, { layout: 'vertical', id: 'application', onFinish: () => setSent(true) },
    h('h2', null, 'Personal Information'),
    h('div', { className: 'row' },
      h(Form.Item, { label: 'Email Address', required: true }, h('div', null, 'jordan.tester@example.com')),
      h(Form.Item, { label: 'Prefix', name: 'prefix' }, h(Select, { options: list(['Mr.', 'Ms.', 'Mrs.', 'Dr.'], 1) })),
      h(Form.Item, { label: 'First Name', name: 'firstName', required: true }, h(Input)),
      h(Form.Item, { label: 'Middle Name', name: 'middleName' }, h(Input)),
      h(Form.Item, { label: 'Last Name', name: 'lastName', required: true }, h(Input)),
      h(Form.Item, { label: 'Suffix', name: 'suffix' }, h(Select, { options: list(['Jr.', 'Sr.', 'II', 'III'], 10) })),
      h(Form.Item, { label: 'LinkedIn Profile', name: 'linkedin' }, h(Input)),
      h('div'),
      phone('homePhone', 'Home Phone Number', false),
      phone('mobilePhone', 'Mobile Phone Number', true, 'CA'),
      h(Form.Item, { label: 'Preferred Contact Method', name: 'contactMethod', required: true }, h(Select, { options: list(['Email', 'Phone', 'Text Message'], 20) })),
      h('div'),
      h(Form.Item, { label: 'Country', name: 'country' }, h(Select, { options: list(${JSON.stringify(DAYFORCE_COUNTRIES)}, 1000) })),
      h(Form.Item, { label: 'State/Province', name: 'state' }, h(Select, { showSearch: true, optionFilterProp: 'label', options: list(${JSON.stringify(DAYFORCE_STATES)}, 2000) })),
      h(Form.Item, { label: 'Address Line 1', name: 'address1' }, h(Input)),
      h(Form.Item, { label: 'Address Line 2', name: 'address2' }, h(Input)),
      h(Form.Item, { label: 'City', name: 'city', required: true }, h(Input)),
      h(Form.Item, { label: 'Zip / Postal Code', name: 'zip', required: true }, h(Input)),
      h(Form.Item, { label: 'How did you hear about this job?', name: 'heard', required: true }, h(Select, { options: list(['Company Website', 'Glassdoor', 'Indeed', 'LinkedIn', 'Employee Referral', 'Other'], 3000) }))),
    h(Button, { type: 'primary', htmlType: 'submit' }, 'Submit'));
}
ReactDOM.createRoot(document.getElementById('root')).render(h(App));
</script></body></html>`;

const WD_DONE = (company) =>
  page(`Application Submitted — ${company}`, '<h1>Application Submitted</h1><p>You have successfully applied. We will review your application.</p>');

export function startFake() {
  /** control.failLookup: romva.space's job list fails (the page's job can't be looked up). */
  const control = { failLookup: false };
  const bids = new Map(
    [
      ['11111111-1111-4111-8111-111111111111', 101, 'Acme Robotics', 'Software Engineer', '/jobs/1'],
      ['22222222-2222-4222-8222-222222222222', 102, 'Globex', 'Backend Engineer', '/jobs/2'],
      ['33333333-3333-4333-8333-333333333333', 103, 'Initech', 'Platform Engineer', '/jobs/3'],
      ['44444444-4444-4444-8444-444444444444', 104, 'Hooli', 'Data Engineer', '/jobs/4'],
      ['55555555-5555-4555-8555-555555555555', 105, 'Acme Workday', 'Senior Engineer', '/wd/acme-wd/job'],
      ['66666666-6666-4666-8666-666666666666', 106, 'Globex Workday', 'Senior Engineer', '/wd/globex-wd/job'],
      ['77777777-7777-4777-8777-777777777777', 107, 'Vandelay', 'Site Reliability Engineer', '/jobs/7'],
      ['88888888-8888-4888-8888-888888888888', 108, 'Umbrella', 'Security Engineer', '/jobs/8'],
      ['99999999-9999-4999-8999-999999999999', 109, 'Nimbus', 'Staff Engineer (Remote)', '/jobs/9'],
      ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 110, 'Initrode', 'Cloud Engineer', '/icims/job'],
      ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 111, 'Wayne Enterprises', 'Frontend Engineer', '/jobvite/11', 'jobs.jobvite.com'],
      ['cccccccc-cccc-4ccc-8ccc-cccccccccccc', 112, 'Stark Industries', 'QA Engineer', '/taleo/12', 'acme.taleo.net'],
    ].map(([id, number, company, role, path, host], i) => [id, { id, number, company, role, path, host, status: 'Draft', createdAt: new Date(Date.now() - (20 - i) * 60_000).toISOString() }]),
  );
  // The shared answer defaults (one Profile).
  const shared = {
    version: 1,
    savedAt: new Date(Date.now() - 3_600_000).toISOString(),
    savedBy: 'maria · Qt app',
    defaults: structuredClone(FIRST_DEFAULTS),
    history: [{ version: 1, savedAt: new Date(Date.now() - 3_600_000).toISOString(), savedBy: 'maria · Qt app', summary: 'First answers' }],
    saved: [],
    password: '',
    puts: [], // every PUT's body
    conflicts: 0,
    missing: false, // true: answers as an older romva.space (403 for these calls)
    learned: [], // Study: the questions betaR met (one per site and question)
    // betaR 2.9.0: the Profile's question list (Edit Profile → Questions) betaR downloads.
    questions: { version: 'q1', items: [{ question: 'Primary language', answer: 'Spanish', group: 'q:primary language' }], technical: [] },
    questionHits: 0,
    // betaR 3.0.0 (QUESTION-GROUPS-PLAN phase 2): the live streams open now, answers betaR saved
    // (Study / Save to profile / ChatGPT's), and Generate parts for betaR's AI tab.
    liveStreams: [],
    liveOpened: 0,
    questionSaves: [],
    generateJobs: [], // { id, provider, site, name, prompt, items, status, result }
  };
  /** romva.space's live signal to every betaR connected ('questions', 'defaults', 'generate'). */
  const signal = (...signals) => {
    for (const res of shared.liveStreams) res.write(`event: questions\ndata: ${JSON.stringify({ signals })}\n\n`);
    return shared.liveStreams.length;
  };
  /** Another bidder saves (a new version), as from another computer. */
  const otherSave = (change, summary = 'Another bidder’s change') => {
    change(shared.defaults);
    shared.version += 1;
    shared.savedAt = new Date().toISOString();
    shared.savedBy = 'maria · Qt app';
    shared.history.unshift({ version: shared.version, savedAt: shared.savedAt, savedBy: shared.savedBy, summary });
  };
  const tenants = { 'acme-wd': 'Acme Workday', 'globex-wd': 'Globex Workday' };
  // Workday accounts by site: Globex's was made before (with the same password), Acme's is new.
  const accounts = { 'acme-wd': {}, 'globex-wd': { [APPLICANT.email]: PASSWORD }, icims: { [APPLICANT.email]: PASSWORD } };
  const accountLog = []; // "created acme-wd", "signed in globex-wd", "refused …"
  const submissions = {}; // path → raw body
  const mailAsks = []; // the query of each /api/mail/code ask
  let mailCodeGiven = false;
  const calls = [];
  let base = '';
  /** A job's link: on its own host (mapped here by the test) or on this server. */
  const urlOf = (b) => b.url || (b.host ? `http://${b.host}:${new URL(base).port}${b.path}` : base + b.path);

  const json = (res, status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const html = (res, body, status = 200, headers = {}) => {
    res.writeHead(status, { 'content-type': 'text/html', ...headers });
    res.end(body);
  };
  const redirect = (res, to, headers = {}) => {
    res.writeHead(303, { location: to, ...headers });
    res.end();
  };
  const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=')));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, base || 'http://127.0.0.1');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      if (path.startsWith('/api/')) {
        calls.push(`${req.method} ${path}`);
        if (req.headers.authorization !== 'Bearer rmv_test') return json(res, 401, { error: { message: 'bad token' } });
      }
      // The Profile's Outlook (romva.space reads it): job 7's security code, once.
      if (path === '/api/mail/code') {
        mailAsks.push(url.search);
        if (mailCodeGiven) return json(res, 200, { code: null, link: null, from: '', subject: '', receivedAt: null });
        mailCodeGiven = true;
        return json(res, 200, { code: 'K7Q2M9XP', link: null, from: 'Vandelay', subject: 'Security code for your application to Vandelay', receivedAt: new Date().toISOString() });
      }
      if (path === '/api/auth/me') return json(res, 200, { token: { profile: { id: 'prof-1', name: 'Jordan Tester' }, label: 'test', expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString() } });
      if (path === '/api/auto-make/apply/next') {
        const skip = new Set(String(url.searchParams.get('skip') || '').split(',').filter(Boolean));
        const limit = Number(url.searchParams.get('limit') || 3);
        const jobs = [...bids.values()]
          .filter((b) => b.status === 'Draft' && !skip.has(b.id))
          .sort((a, b) => a.number - b.number)
          .slice(0, limit)
          .map((b) => ({ bidId: b.id, number: b.number, company: b.company, role: b.role, jobUrl: urlOf(b) }));
        return json(res, 200, { jobs });
      }
      if (control.failLookup && (path === '/api/auto-make/apply/all' || path === '/api/bids')) return json(res, 500, { error: { message: 'romva.space is busy' } });
      if (path === '/api/auto-make/apply/all') {
        return json(res, 200, { jobs: [...bids.values()].map((b) => ({ bidId: b.id, number: b.number, company: b.company, role: b.role, jobUrl: urlOf(b), status: b.status, createdAt: b.createdAt })) });
      }
      let m;
      if ((m = /^\/api\/auto-make\/apply\/([0-9a-f-]{36})$/.exec(path))) {
        const b = bids.get(m[1]);
        if (!b) return json(res, 404, { error: { message: 'no bid' } });
        return json(res, 200, {
          bidId: b.id,
          company: b.company,
          role: b.role,
          jobUrl: urlOf(b),
          applicant: APPLICANT,
          resume: { name: `Jordan_Tester_${b.company.replace(/\W+/g, '_')}_resume.pdf`, base64: PDF },
          coverLetter: { name: `Jordan_Tester_${b.company.replace(/\W+/g, '_')}_cover_letter.pdf`, base64: PDF },
          jobDescription: `${b.role} at ${b.company}. Build reliable systems.${b.number === 109 ? ' Pay: $140,000 - $180,000 a year.' : ''}`,
          resumeText: b.resumeText || JSON.stringify({ roleTitles: ['Senior Software Engineer', 'Software Engineer'], companies: ['Airbnb', 'PayPal'], bullets: [['Led the payments platform.'], ['Built the risk service.']], summary: 'Engineer.', skills: ['Go', 'TypeScript'] }),
          coverLetterText: 'Dear team, …',
        });
      }
      if ((m = /^\/api\/bids\/([0-9a-f-]{36})$/.exec(path))) {
        const b = bids.get(m[1]);
        return b ? json(res, 200, { id: b.id, number: b.number, status: b.status, company: b.company, role: b.role }) : json(res, 404, { error: { message: 'no bid' } });
      }
      if (path === '/api/bids/bulk/status' && req.method === 'POST') {
        const { ids = [], status } = JSON.parse(body.toString() || '{}');
        for (const id of ids) if (bids.has(id)) bids.get(id).status = status;
        return json(res, 200, { updated: ids.length });
      }
      if (path === '/api/maker/next') return json(res, 200, {});
      if (path.startsWith('/api/maker/')) return json(res, 200, { ok: true });
      if (path === '/api/auto-make/computers') return json(res, 200, []);
      if (/^\/api\/profiles\/[^/]+\/prompts$/.test(path)) return json(res, 200, { resumePrompt: 'x', hasOwnTemplate: true });
      // The shared answer defaults (romva.space's apply-defaults calls).
      const readJson = () => JSON.parse(body.toString() || '{}');
      // An older romva.space: its token rules do not have these calls yet.
      if (shared.missing && /\/(apply-defaults|job-site-password)/.test(path)) return json(res, 403, { error: { message: 'A Romva token may only be used for its own Profile.' } });
      if (path === '/api/profiles/prof-1' && req.method === 'GET') return json(res, 200, PROFILE_DETAIL);
      if (path === '/api/profiles/prof-1/apply-defaults' && req.method === 'GET') {
        return json(res, 200, {
          version: shared.version,
          savedAt: shared.version ? shared.savedAt : null,
          savedBy: shared.version ? shared.savedBy : '',
          defaults: shared.version ? shared.defaults : null,
          saved: shared.saved,
          seed: { gender: 'Male', ethnicity: 'South Asian' },
          hasJobSitePassword: Boolean(shared.password),
        });
      }
      if (path === '/api/profiles/prof-1/apply-defaults' && req.method === 'PUT') {
        const input = readJson();
        shared.puts.push(input);
        // A test's "someone else saves just before this one" (once).
        if (typeof shared.beforePut === 'function') {
          const hook = shared.beforePut;
          shared.beforePut = null;
          hook();
        }
        if (input.baseVersion !== shared.version) {
          shared.conflicts += 1;
          return json(res, 409, {
            error: {
              code: 'CONFLICT',
              message: 'Someone saved these answers since you loaded them: review, then save again.',
              data: { version: shared.version, savedAt: shared.savedAt, savedBy: shared.savedBy, defaults: shared.version ? shared.defaults : null },
            },
          });
        }
        shared.version += 1;
        shared.defaults = input.defaults;
        shared.savedAt = new Date().toISOString();
        shared.savedBy = `token · ${input.computer || ''}`;
        shared.history.unshift({ version: shared.version, savedAt: shared.savedAt, savedBy: shared.savedBy, summary: input.summary || '' });
        return json(res, 200, { version: shared.version, savedAt: shared.savedAt, savedBy: shared.savedBy });
      }
      if (path === '/api/profiles/prof-1/apply-defaults/history') return json(res, 200, shared.history);
      // betaR 2.9.0: the Profile's question list, only its version when betaR has it already.
      if (path === '/api/profiles/prof-1/questions/betar' && req.method === 'GET') {
        shared.questionHits += 1;
        const known = new URL(req.url, 'http://x').searchParams.get('version');
        return json(res, 200, known === shared.questions.version ? { version: known, same: true } : shared.questions);
      }
      // betaR 3.0.0: the live stream (Server-Sent Events), held open.
      if (path === '/api/profiles/prof-1/questions/live' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
        res.write('retry: 5000\n\n: connected\n\n');
        shared.liveStreams.push(res);
        shared.liveOpened += 1;
        const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
        res.on('close', () => {
          clearInterval(ping);
          shared.liveStreams = shared.liveStreams.filter((item) => item !== res);
        });
        return undefined;
      }
      // betaR 3.0.0: answers from the Autofill window / ChatGPT's become the Profile's answers.
      if (path === '/api/profiles/prof-1/questions/save' && req.method === 'POST') {
        const input = readJson();
        shared.questionSaves.push(input);
        let saved = 0;
        for (const item of input.items ?? []) {
          const key = String(item.question).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
          const has = shared.questions.items.find((row) => row.group === `q:${key}`);
          if (has && input.origin === 'forms') continue;
          shared.questions.items = [...shared.questions.items.filter((row) => row.group !== `q:${key}`), { question: item.question, answer: item.answer, group: `q:${key}` }];
          saved += 1;
        }
        if (saved) shared.questions.version = `q${Date.now()}`;
        return json(res, 200, { saved, skipped: [] });
      }
      // betaR 3.0.0: Generate parts for its AI tab.
      if (path === '/api/profiles/prof-1/questions/generate/next' && req.method === 'GET') {
        const job = shared.generateJobs.find((item) => item.status === 'queued');
        if (!job) return json(res, 200, { job: null });
        job.status = 'taken';
        job.takenBy = new URL(req.url, 'http://x').searchParams.get('worker') || '';
        const { id, provider, site, name, prompt, items } = job;
        return json(res, 200, { job: { id, provider, site, name, prompt, items } });
      }
      const generateResult = path.match(/^\/api\/profiles\/prof-1\/questions\/generate\/([^/]+)\/result$/);
      if (generateResult && req.method === 'POST') {
        const job = shared.generateJobs.find((item) => item.id === generateResult[1]);
        if (!job) return json(res, 404, { error: { message: 'No such Generate part.' } });
        job.result = readJson();
        job.status = job.result.answers?.length ? 'done' : 'failed';
        return json(res, 200, { saved: job.result.answers?.length ?? 0, status: job.status });
      }
      // Study: the questions betaR met on a site's forms (every site).
      if (path === '/api/profiles/prof-1/apply-defaults/learned' && req.method === 'POST') {
        const input = readJson();
        // As romva.space (betaR 2.8.0): every site, whatever its Study switch says.
        const now = new Date().toISOString();
        let learned = 0;
        for (const field of input.fields || []) {
          const key = String(field.question || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
          if (!key) continue;
          let row_ = shared.learned.find((item) => item.site === input.site && item.key === key);
          if (!row_) {
            row_ = { id: `1ea7ed00-0000-4000-8000-${String(shared.learned.length + 1).padStart(12, '0')}`, site: input.site, key, seenCount: 0, dismissed: false, firstSeenAt: now };
            shared.learned.push(row_);
          }
          const empty = Array.isArray(field.answer) ? !field.answer.length : !String(field.answer ?? '').trim();
          Object.assign(row_, {
            question: field.question,
            element: field.element || '',
            options: field.options || [],
            required: Boolean(field.required),
            lastAnswer: empty ? null : field.answer,
            lastSource: field.source || '',
            lastJob: input.job || '',
            ...(field.step ? { step: field.step, stepTitle: field.stepTitle || '' } : {}),
            seenCount: row_.seenCount + 1,
            lastSeenAt: now,
          });
          learned += 1;
        }
        return json(res, 200, { study: true, learned });
      }
      if (path === '/api/profiles/prof-1/apply-defaults/learned') {
        const site = url.searchParams.get('site');
        return json(res, 200, shared.learned.filter((item) => !site || item.site === site).map(({ key, ...item }) => item));
      }
      if ((m = /^\/api\/profiles\/prof-1\/apply-defaults\/learned\/([0-9a-f-]+)$/.exec(path))) {
        const item = shared.learned.find((row_) => row_.id === m[1]);
        if (!item) return json(res, 404, { error: { message: 'No such learned question.' } });
        if (req.method === 'PATCH') {
          item.dismissed = Boolean(readJson().dismissed);
          const { key, ...shown } = item;
          return json(res, 200, shown);
        }
        if (req.method === 'DELETE') {
          shared.learned = shared.learned.filter((row_) => row_.id !== m[1]);
          res.writeHead(204);
          return res.end();
        }
      }
      if (path === '/api/profiles/prof-1/apply-defaults/saved' && req.method === 'POST') {
        const input = readJson();
        const key = String(input.question || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
        let row_ = shared.saved.find((item) => item.key === key);
        if (!row_) {
          row_ = { id: `5a7ed000-0000-4000-8000-${String(shared.saved.length + 1).padStart(12, '0')}`, key };
          shared.saved.unshift(row_);
        }
        Object.assign(row_, { question: input.question, answer: input.answer, site: input.site || '', savedBy: `token · ${input.computer || ''}`, at: new Date().toISOString() });
        return json(res, 200, row_);
      }
      if ((m = /^\/api\/profiles\/prof-1\/apply-defaults\/saved\/([0-9a-f-]+)$/.exec(path)) && req.method === 'DELETE') {
        const before = shared.saved.length;
        shared.saved = shared.saved.filter((item) => item.id !== m[1]);
        if (before === shared.saved.length) return json(res, 404, { error: { message: 'No such saved answer.' } });
        res.writeHead(204);
        return res.end();
      }
      if (path === '/api/profiles/prof-1/job-site-password') {
        if (req.method === 'PUT') {
          shared.password = String(readJson().password ?? '');
          return json(res, 200, { set: Boolean(shared.password) });
        }
        return json(res, 200, { password: shared.password });
      }
      if (path.startsWith('/api/')) return json(res, 404, { error: { message: `fake has no ${path}` } });

      // The Workday-style sites.
      if ((m = /^\/wd\/([a-z-]+)\/(.+)$/.exec(path)) && tenants[m[1]]) {
        const tenant = m[1];
        const company = tenants[tenant];
        const rest = m[2];
        const signedIn = cookies(req)[`wd_${tenant}`] === '1';
        const cookie = { 'set-cookie': `wd_${tenant}=1; Path=/wd/${tenant}; SameSite=Lax` };
        if (rest === 'job') return html(res, wdJob(tenant, company));
        if (rest === 'login') return signedIn ? redirect(res, `/wd/${tenant}/apply/1`) : html(res, wdAccount(tenant, company, 'create'));
        if (rest === 'signin' && req.method === 'GET') return html(res, wdAccount(tenant, company, 'signin'));
        if ((rest === 'create' || rest === 'signin') && req.method === 'POST') {
          const { email, password } = JSON.parse(body.toString() || '{}');
          if (rest === 'create') {
            if (accounts[tenant][email]) {
              accountLog.push(`exists ${tenant}`);
              return json(res, 409, { error: 'An account already exists for this email address. Sign in instead.' });
            }
            accounts[tenant][email] = password;
            accountLog.push(`created ${tenant}`);
            res.writeHead(200, { 'content-type': 'application/json', ...cookie });
            return res.end('{"ok":true}');
          }
          if (accounts[tenant][email] !== password) {
            accountLog.push(`refused ${tenant}`);
            return json(res, 401, { error: 'Wrong email address or password.' });
          }
          accountLog.push(`signed in ${tenant}`);
          res.writeHead(200, { 'content-type': 'application/json', ...cookie });
          return res.end('{"ok":true}');
        }
        if ((m = /^apply\/(\d)$/.exec(rest))) {
          const n = Number(m[1]);
          if (!signedIn) return redirect(res, `/wd/${tenant}/login`);
          if (req.method === 'POST') {
            submissions[`/wd/${tenant}/apply/${n}`] = body.toString('latin1');
            return n === 5 ? redirect(res, `/wd/${tenant}/done`) : redirect(res, `/wd/${tenant}/apply/${n + 1}`);
          }
          return html(res, wdStep(tenant, company, n));
        }
        if (rest === 'done') return html(res, WD_DONE(company));
      }

      // The iCIMS-style site.
      if (path === '/icims/job') return html(res, ICIMS.job);
      if (path === '/icims/login') return html(res, ICIMS.login);
      const form = () => Object.fromEntries(new URLSearchParams(body.toString()));
      if (path === '/icims/login2' && req.method === 'POST') {
        accountLog.push('icims email');
        return html(res, ICIMS.password(form().email || ''));
      }
      if (path === '/icims/signin' && req.method === 'POST') {
        const { email, password } = form();
        if (accounts.icims[email] !== password) {
          accountLog.push('refused icims');
          return html(res, ICIMS.password(email, 'Your password is incorrect.'));
        }
        accountLog.push('signed in icims');
        return redirect(res, '/icims/apply', { 'set-cookie': 'icims=1; Path=/icims; SameSite=Lax' });
      }
      if (path === '/icims/apply') return cookies(req).icims === '1' ? html(res, ICIMS.form) : redirect(res, '/icims/login');

      if (path === '/jobs/3/login' && req.method === 'POST') return html(res, signInPage('Incorrect email or password.'));
      if (path === '/jobs/7/submit' && req.method === 'POST') {
        submissions[path] = body.toString('latin1');
        return html(res, CODE_PAGE);
      }
      if (path === '/jobs/7/code' && req.method === 'POST') {
        submissions[path] = body.toString('latin1');
        return html(res, /security_code=K7Q2M9XP/.test(submissions[path]) ? THANKS : CODE_PAGE);
      }
      if (path === '/jobs/8') return html(res, COMPANY_FRAME_PAGE(base));
      if (path === '/dayforce/13') return html(res, DAYFORCE_PAGE);
      if (path === '/jobdiva/14') return html(res, JOBDIVA_PAGE);
      if (/\/submit$/.test(path) && req.method === 'POST') {
        submissions[path] = body.toString('latin1');
        return html(res, THANKS);
      }
      const known = JOB_PAGES[path];
      if (known) return html(res, known);
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({ url: base, profile: PROFILE_DETAIL.profile, bids, control, submissions, mailAsks, calls, accounts, accountLog, shared, otherSave, signal, close: () => { for (const res of shared.liveStreams) res.destroy(); server.close(); } });
    });
  });
}
