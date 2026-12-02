/**
 * The survey's job sites (apply platforms), known from a job link's address, and the
 * public job-board APIs that list a company's open jobs (Greenhouse, Ashby, Lever): a
 * closed job's company usually has another open job with the same form.
 */

/** Host words → platform, first match wins. */
const HOSTS = [
  [/myworkdayjobs\.com$|myworkdaysite\.com$|\.workday\.com$/, 'workday'],
  [/greenhouse\.io$/, 'greenhouse'],
  [/ashbyhq\.com$/, 'ashby'],
  [/lever\.co$/, 'lever'],
  [/icims\.com$/, 'icims'],
  [/smartrecruiters\.com$/, 'smartrecruiters'],
  [/workable\.com$/, 'workable'],
  [/bamboohr\.com$/, 'bamboohr'],
  [/jobvite\.com$/, 'jobvite'],
  [/taleo\.net$/, 'taleo'],
  [/successfactors\.(com|eu)$|sapsf\.(com|eu|cn)$/, 'successfactors'],
  [/workforcenow\.adp\.com$|recruiting\.adp\.com$|\.adp\.com$/, 'adp'],
  [/jobdiva\.com$/, 'jobdiva'],
  [/rippling\.com$/, 'rippling'],
  [/paylocity\.com$/, 'paylocity'],
  [/applytojob\.com$|jazzhr\.com$|jazz\.co$/, 'jazzhr'],
  [/oraclecloud\.com$/, 'oracle'],
  [/dayforcehcm\.com$/, 'dayforce'],
  [/ultipro\.com$|ukg\.net$|ukg\.com$/, 'ukg'],
  [/paycomonline\.(net|com)$/, 'paycom'],
  [/comeet\.(com|co)$/, 'comeet'],
  [/breezy\.hr$/, 'breezy'],
  [/recruitee\.com$/, 'recruitee'],
  [/teamtailor\.com$/, 'teamtailor'],
  [/gem\.com$/, 'gem'],
  [/pinpointhq\.com$/, 'pinpoint'],
  [/dover\.com$/, 'dover'],
  [/gusto\.com$/, 'gusto'],
  [/careers-page\.com$/, 'careers-page'],
  [/recruiterflow\.com$/, 'recruiterflow'],
  [/kula\.ai$/, 'kula'],
  [/join\.com$/, 'join'],
  [/avature\.net$/, 'avature'],
  [/saashr\.com$/, 'ukg-ready'],
  [/governmentjobs\.com$/, 'neogov'],
  [/careerplug\.com$/, 'careerplug'],
  [/isolvedhire\.com$/, 'isolved'],
  [/hiringthing\.com$/, 'hiringthing'],
  [/catsone\.com$/, 'catsone'],
  [/crelate\.com$/, 'crelate'],
  [/ripplehire\.com$/, 'ripplehire'],
  [/hirebridge\.com$/, 'hirebridge'],
  [/jibeapply\.com$/, 'jibe'],
  [/turbohire\.co$/, 'turbohire'],
  [/careerpuck\.com$/, 'careerpuck'],
  [/ycombinator\.com$/, 'ycombinator'],
  [/linkedin\.com$/, 'linkedin'],
  [/indeed\.com$/, 'indeed'],
  [/ziprecruiter\.com$/, 'ziprecruiter'],
  [/glassdoor\.(com|co\.\w+)$/, 'glassdoor'],
  [/dice\.com$/, 'dice'],
  [/jobright\.ai$/, 'jobright'],
  [/hiring\.cafe$/, 'hiringcafe'],
  [/builtin\.com$|builtin\w+\.com$/, 'builtin'],
  [/wellfound\.com$|angel\.co$/, 'wellfound'],
];

/** Job boards: their own apply is never automated (betaR leaves them for you). */
export const BOARDS = new Set(['linkedin', 'indeed', 'ziprecruiter', 'glassdoor', 'dice', 'jobright', 'hiringcafe', 'builtin', 'wellfound']);

const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** The platform a job link is on; a company's own careers site is "company:<host>". */
export function platformOf(url) {
  const host = hostOf(url);
  if (!host) return 'unknown';
  for (const [re, name] of HOSTS) if (re.test(host)) return name;
  // A Greenhouse board embedded in a company page (?gh_jid=…).
  if (/[?&]gh_jid=\d+/.test(url)) return 'greenhouse-embed';
  return `company:${host}`;
}

/** The company a link is for (its board name on the site), else the application's company. */
export function companyKey(url, company = '') {
  let u = null;
  try {
    u = new URL(url);
  } catch {
    return String(company).toLowerCase();
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  const gh = greenhouseBoard(url);
  if (gh) return gh;
  if (/ashbyhq\.com$|lever\.co$|smartrecruiters\.com$|workable\.com$|rippling\.com$|recruitee\.com$/.test(host) && parts[0]) return parts[0].toLowerCase();
  if (/myworkdayjobs|icims|bamboohr|breezy|applytojob|teamtailor|paylocity|dayforcehcm|ultipro|oraclecloud|jobvite/.test(host)) return `${host.split('.')[0]}|${parts[0] || ''}|${u.searchParams.get('cid') || ''}`.toLowerCase();
  return `${host}|${String(company).toLowerCase()}`;
}

/** A Greenhouse board token from a job link (job-boards / boards / embed?for=). */
export function greenhouseBoard(url) {
  try {
    const u = new URL(url);
    if (!/greenhouse\.io$/.test(u.hostname)) return '';
    const forBoard = u.searchParams.get('for');
    if (forBoard) return forBoard.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean);
    return parts[0] && parts[0] !== 'embed' ? parts[0].toLowerCase() : '';
  } catch {
    return '';
  }
}

const TECH_TITLE = /engineer|developer|software|data|machine learning|\bml\b|\bai\b|platform|backend|back-end|frontend|front-end|full[- ]?stack|devops|\bsre\b|reliability|security|cloud|architect/i;

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

/**
 * An open job's application form at the same company (Greenhouse, Ashby, Lever public job
 * boards), an engineering one when there is one; null when the board has none or is gone.
 */
export async function liveFormFor(url, platform) {
  try {
    if (platform === 'greenhouse') {
      const board = greenhouseBoard(url);
      if (!board) return null;
      const data = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`);
      const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
      const job = jobs.find((j) => TECH_TITLE.test(j.title || '')) || jobs[0];
      return job ? `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(board)}&token=${job.id}` : null;
    }
    if (platform === 'ashby') {
      const org = new URL(url).pathname.split('/').filter(Boolean)[0];
      if (!org) return null;
      const data = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}`);
      const jobs = (Array.isArray(data?.jobs) ? data.jobs : []).filter((j) => j.isListed !== false);
      const job = jobs.find((j) => TECH_TITLE.test(j.title || '')) || jobs[0];
      if (!job) return null;
      const id = job.id || String(job.jobUrl || '').split('/').pop();
      return `https://jobs.ashbyhq.com/${encodeURIComponent(org)}/${id}/application`;
    }
    if (platform === 'lever') {
      const company = new URL(url).pathname.split('/').filter(Boolean)[0];
      if (!company) return null;
      const jobs = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(company)}?mode=json`);
      const list = Array.isArray(jobs) ? jobs : [];
      const job = list.find((j) => TECH_TITLE.test(j.text || '')) || list[0];
      return job?.hostedUrl ? `${job.hostedUrl.replace(/\/$/, '')}/apply` : null;
    }
  } catch {
    return null;
  }
  return null;
}
