/**
 * betaR 3.0.0 — Generate in the AI's browser tab (QUESTION-GROUPS-PLAN phase 2). On romva.space,
 * Edit Profile → Questions → Generate with an AI that has no API key (romva's or the person's) puts
 * the questions in a queue, about 40 a part. betaR on that Profile's token takes one part at a time
 * (GET …/questions/generate/next), asks the chosen AI's tab (ChatGPT, Claude, Gemini, DeepSeek or
 * Grok, signed in) through the same chat queue as the forms' questions (apply/ai-answers.js), and
 * sends the answers back (POST …/questions/generate/:id/result); the Profile page shows them with the
 * "AI" label. A tab that could not answer (signed out, closed) sends why, and the page says so.
 *
 * When: romva.space's live stream says a part waits ("generate"), when betaR starts, and every
 * few minutes as a backup.
 */

import { api, note } from './romva.js';
import * as ai from './ai-answers.js';

/** The backup check (the live stream is the quick one). */
export const CHECK_MS = 5 * 60_000;

let computerName = async () => {
  const { makerWorker } = await chrome.storage.local.get('makerWorker');
  return String(makerWorker || 'chrome');
};
export function useComputerName(fn) {
  computerName = async () => String((await fn().catch(() => '')) || 'chrome');
}

const path = (profileId, rest) => `/api/profiles/${encodeURIComponent(profileId)}/questions${rest}`;

let taking = false;

/** Takes the next waiting part for this Profile, unless one is being asked here already. */
export async function pump(profileId) {
  if (!profileId || taking) return null;
  taking = true;
  try {
    if (await ai.generateBusy()) return null;
    const worker = await computerName();
    const got = await api(path(profileId, `/generate/next?worker=${encodeURIComponent(worker)}`)).catch(() => null);
    const job = got?.job;
    if (!job?.id) return null;
    const items = (Array.isArray(job.items) ? job.items : []).filter((item) => item && item.id);
    await ai.enqueue({
      applicationId: `generate:${job.id}`,
      prompt: String(job.prompt || ''),
      questions: items.map((item) => ({ id: String(item.id), question: String(item.question || ''), options: Array.isArray(item.choices) ? item.choices : [] })),
      label: `Generate (${job.name || 'AI'})`,
      site: String(job.site || 'chatgpt'),
      generate: { profileId, jobId: job.id, name: String(job.name || 'AI'), count: items.length },
    });
    void note(`Generate: ${items.length} question(s) of the Profile sent to ${job.name || 'the AI'}'s tab (romva.space → Edit Profile → Questions)`);
    return job;
  } finally {
    taking = false;
  }
}

/** A chat ended (ai-answers.js): a Generate part's answers (or why there are none) go back to romva.space. */
export async function onFinished(task, raw) {
  const generate = raw?.generate;
  if (!generate?.jobId || !generate.profileId) return;
  const worker = await computerName();
  const answers =
    task.status === 'completed'
      ? (task.answers?.answers ?? [])
          .map((item) => ({ id: String(item.id || ''), answer: Array.isArray(item.value) ? item.value.map((v) => String(v)) : String(item.value ?? '') }))
          .filter((item) => item.id && (Array.isArray(item.answer) ? item.answer.length : item.answer.trim()))
          .slice(0, 80)
      : [];
  const error = task.status === 'completed' ? '' : String(task.error || (task.status === 'cancelled' ? 'Stopped in betaR.' : `${generate.name} could not answer.`)).slice(0, 300);
  try {
    const result = await api(path(generate.profileId, `/generate/${encodeURIComponent(generate.jobId)}/result`), {
      method: 'POST',
      body: { answers, error: answers.length ? '' : error || `${generate.name} gave no answers.`, worker },
    });
    if (answers.length) void note(`Generate: ${result?.saved ?? 0} answer(s) from ${generate.name} saved on the Profile's Questions`);
    else void note(`Generate: ${generate.name} could not answer — ${error || 'no answers'}`, 'error');
  } catch (sendError) {
    void note(`Generate: the answers could not be sent to romva.space — ${sendError.message}`, 'error');
  }
  // The next part, if one waits.
  setTimeout(() => void pump(generate.profileId), 1000);
}
