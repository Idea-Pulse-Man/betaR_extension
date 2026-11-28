/**
 * A fake romva.space for betaR's end-to-end test (test/e2e.mjs): the API routes
 * betaR calls with the token, and three job pages to apply to —
 *   /jobs/1  a one-page form (name, email, phone, Resume, work authorization, sponsorship, EEO)
 *   /jobs/2  a two-page form (Next, then Submit)
 *   /jobs/3  a sign-in page (left for the person)
 *   /jobs/4  a one-page form opened with romva.space's Apply button (filled, the person submits)
 * A submitted form answers "Thank you for applying" and its body is kept, to check what was sent.
 */
import http from 'node:http';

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
  currentCompany: 'Airbnb',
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
<style>body{font:15px system-ui;max-width:720px;margin:24px auto} label{display:block;margin-top:12px} input,select{display:block;margin-top:4px;padding:6px;width:320px} fieldset{margin-top:12px} fieldset label{display:inline;margin-right:16px} fieldset input{display:inline;width:auto} button{margin-top:18px;padding:8px 18px}</style>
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
  '/jobs/4': page(
    'Data Engineer at Hooli',
    `<h1>Data Engineer</h1><p>Hooli · Mountain View</p>
<form action="/jobs/4/submit" method="post" enctype="multipart/form-data" id="application">
  <h2>Apply for this job</h2>${contactFields}${workFields}
  <button type="submit">Submit Application</button>
</form>`,
  ),
  '/jobs/3': page(
    'Platform Engineer at Initech',
    `<h1>Sign in to apply</h1><p>Initech careers</p>
<form action="/jobs/3/login" method="post">
  <label for="user">Email</label><input id="user" name="user" type="email">
  <label for="pass">Password</label><input id="pass" name="pass" type="password">
  <button type="submit">Sign in</button>
</form>`,
  ),
};

const THANKS = page('Application submitted', '<h1>Thank you for applying!</h1><p>Your application has been submitted. We will be in touch.</p>');

export function startFake() {
  const bids = new Map(
    [
      ['11111111-1111-4111-8111-111111111111', 101, 'Acme Robotics', 'Software Engineer', '/jobs/1'],
      ['22222222-2222-4222-8222-222222222222', 102, 'Globex', 'Backend Engineer', '/jobs/2'],
      ['33333333-3333-4333-8333-333333333333', 103, 'Initech', 'Platform Engineer', '/jobs/3'],
      ['44444444-4444-4444-8444-444444444444', 104, 'Hooli', 'Data Engineer', '/jobs/4'],
    ].map(([id, number, company, role, path], i) => [id, { id, number, company, role, path, status: 'Draft', createdAt: new Date(Date.now() - (10 - i) * 60_000).toISOString() }]),
  );
  const submissions = {}; // path → raw body
  const calls = [];
  let base = '';

  const json = (res, status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };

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
      if (path === '/api/auth/me') return json(res, 200, { token: { profile: { id: 'prof-1', name: 'Jordan Tester' }, label: 'test', expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString() } });
      if (path === '/api/auto-make/apply/next') {
        const skip = new Set(String(url.searchParams.get('skip') || '').split(',').filter(Boolean));
        const limit = Number(url.searchParams.get('limit') || 3);
        const jobs = [...bids.values()]
          .filter((b) => b.status === 'Draft' && !skip.has(b.id))
          .sort((a, b) => a.number - b.number)
          .slice(0, limit)
          .map((b) => ({ bidId: b.id, number: b.number, company: b.company, role: b.role, jobUrl: base + b.path }));
        return json(res, 200, { jobs });
      }
      if (path === '/api/auto-make/apply/all') {
        return json(res, 200, { jobs: [...bids.values()].map((b) => ({ bidId: b.id, number: b.number, company: b.company, role: b.role, jobUrl: base + b.path, status: b.status, createdAt: b.createdAt })) });
      }
      let m;
      if ((m = /^\/api\/auto-make\/apply\/([0-9a-f-]{36})$/.exec(path))) {
        const b = bids.get(m[1]);
        if (!b) return json(res, 404, { error: { message: 'no bid' } });
        return json(res, 200, {
          bidId: b.id,
          company: b.company,
          role: b.role,
          jobUrl: base + b.path,
          applicant: APPLICANT,
          resume: { name: `Jordan_Tester_${b.company.replace(/\W+/g, '_')}_resume.pdf`, base64: PDF },
          coverLetter: { name: `Jordan_Tester_${b.company.replace(/\W+/g, '_')}_cover_letter.pdf`, base64: PDF },
          jobDescription: `${b.role} at ${b.company}. Build reliable systems.`,
          resumeText: JSON.stringify({ roleTitles: ['Senior Software Engineer', 'Software Engineer'], companies: ['Airbnb', 'PayPal'], bullets: [['Led the payments platform.'], ['Built the risk service.']], summary: 'Engineer.', skills: ['Go', 'TypeScript'] }),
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
      if (path.startsWith('/api/')) return json(res, 404, { error: { message: `fake has no ${path}` } });

      if (/\/submit$/.test(path) && req.method === 'POST') {
        submissions[path] = body.toString('latin1');
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(THANKS);
      }
      const html = JOB_PAGES[path];
      if (html) {
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(html);
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({ url: base, bids, submissions, calls, close: () => server.close() });
    });
  });
}
