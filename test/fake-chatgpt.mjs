/**
 * A stand-in chatgpt.com for the tests (HTTPS on 127.0.0.1, a self-signed certificate made with
 * openssl): Chrome is started with --host-resolver-rules mapping chatgpt.com here and
 * --ignore-certificate-errors. betaR's real chatgpt.js types the prompt, presses Send and reads
 * the reply as on chatgpt.com.
 *
 * The page answers every question in the prompt's questions list. `mode`:
 *   plain   the reply as text paragraphs, no code block (how ChatGPT often shows "JSON only, no
 *           markdown"), and OUR message shows the prompt kit's example in a code block
 *   fenced  the reply in a ```json code block
 */
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PAGE = (mode) => `<!doctype html><html><head><meta charset="utf-8"><title>ChatGPT</title>
<style>body{font:14px sans-serif;margin:20px} #prompt-textarea{width:90%;height:80px} [data-message-author-role]{border:1px solid #ccc;margin:8px 0;padding:8px;white-space:pre-wrap}</style></head>
<body><main id="thread"></main>
<textarea id="prompt-textarea" name="prompt"></textarea>
<button data-testid="send-button" id="send">Send</button>
<script>
const MODE = ${JSON.stringify(mode)};
const thread = document.getElementById('thread');
/** The questions list in the prompt: the first JSON array of objects with an "id". */
function questionsIn(prompt) {
  // altv's prompt (betaR 1.10.0): '- id "q12" (required, text box): …' with an '  options: "a" | "b"' line.
  const lines = prompt.split('\\n');
  const listed = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^- id "([^"]+)" \\(([^)]*)\\): (.*)$/);
    if (!m) continue;
    const q = { id: m[1], question: m[3], element: /text box/.test(m[2]) ? 'long text' : 'text', options: [], answerStyle: '' };
    const next = lines[i + 1] || '';
    if (/^\\s*options: /.test(next)) q.options = next.replace(/^\\s*options: /, '').split(' | ').map((o) => { try { return JSON.parse(o); } catch { return o; } });
    if (q.options.length === 2 && q.options.some((o) => /^yes$/i.test(o)) && q.options.some((o) => /^no$/i.test(o))) q.answerStyle = 'Yes or No';
    listed.push(q);
  }
  if (listed.length) return listed;
  for (let start = prompt.indexOf('['); start >= 0; start = prompt.indexOf('[', start + 1)) {
    let depth = 0, inString = false;
    for (let i = start; i < prompt.length; i++) {
      const c = prompt[i];
      if (inString) { if (c === '\\\\') i++; else if (c === '"') inString = false; continue; }
      if (c === '"') inString = true;
      else if (c === '[') depth++;
      else if (c === ']' && --depth === 0) {
        // The form's questions (each has an element); not the Profile's own Q&A list, also in the prompt.
        try { const list = JSON.parse(prompt.slice(start, i + 1)); if (Array.isArray(list) && list.length && list[0] && list[0].id && list[0].element) return list; } catch {}
        break;
      }
    }
  }
  return [];
}
function answerFor(q) {
  if (Array.isArray(q.options) && q.options.length) return q.options.length > 1 ? q.options[1] : q.options[0];
  if (/yes or no/i.test(q.answerStyle || '')) return 'Yes';
  return 'Fake ChatGPT: ' + String(q.question).slice(0, 30);
}
document.getElementById('send').addEventListener('click', () => {
  const box = document.getElementById('prompt-textarea');
  const prompt = box.value;
  box.value = '';
  const mine = document.createElement('div');
  mine.setAttribute('data-message-author-role', 'user');
  mine.textContent = prompt;
  if (MODE === 'plain') {
    // A prompt kit's example, shown as a code block in our own message.
    const pre = document.createElement('pre');
    pre.textContent = '{"applicationId": 1, "answers": [{"id": "<question id>", "value": "<string>", "confidence": "high"}]}';
    mine.appendChild(pre);
  }
  thread.appendChild(mine);
  const stop = document.createElement('button');
  stop.setAttribute('data-testid', 'stop-button');
  stop.setAttribute('aria-label', 'Stop streaming');
  stop.textContent = 'Stop';
  document.body.appendChild(stop);
  setTimeout(() => {
    const questions = questionsIn(prompt);
    const json = JSON.stringify({ applicationId: '8', answers: questions.map((q) => ({ id: q.id, value: answerFor(q), confidence: 'high' })) }, null, 2);
    const reply = document.createElement('div');
    reply.setAttribute('data-message-author-role', 'assistant');
    if (MODE === 'fenced') {
      const pre = document.createElement('pre');
      pre.innerHTML = '<div>json</div><div>Copy code</div><code></code>';
      pre.querySelector('code').textContent = json;
      reply.appendChild(pre);
    } else {
      for (const line of json.split('\\n')) { const p = document.createElement('p'); p.textContent = line; reply.appendChild(p); }
    }
    thread.appendChild(reply);
    window.__asked = (window.__asked || 0) + 1;
    stop.remove();
  }, 2500);
});
</script></body></html>`;

/**
 * Gemini, as ai-ask.js reads it (Settings → "AI for form questions": Gemini): a contenteditable
 * ql-editor, a Send button, a signed-in Google account link; the reply in <model-response> (a code
 * block), finished when its Copy button is under it.
 */
const GEMINI_PAGE = PAGE('fenced')
  .replace('<textarea id="prompt-textarea" name="prompt"></textarea>', '<a aria-label="Google Account: Jordan Tester" href="#">J</a><div class="ql-editor" contenteditable="true" role="textbox" id="editor"></div>')
  .replace('<button data-testid="send-button" id="send">Send</button>', '<button aria-label="Send message" id="send">Send</button>')
  .replace("const box = document.getElementById('prompt-textarea');\n  const prompt = box.value;\n  box.value = '';", "const box = document.getElementById('editor');\n  const prompt = box.innerText;\n  box.innerText = '';")
  .replace("mine.setAttribute('data-message-author-role', 'user');", "mine.setAttribute('data-message-author-role', 'user'); mine.className = 'user-query';")
  .replace("const reply = document.createElement('div');\n    reply.setAttribute('data-message-author-role', 'assistant');", "const reply = document.createElement('model-response');")
  .replace("    thread.appendChild(reply);", "    const copy = document.createElement('button'); copy.setAttribute('aria-label', 'Copy'); copy.textContent = 'Copy'; reply.appendChild(copy);\n    thread.appendChild(reply);");

export async function startFakeChatGpt(mode = 'plain') {
  const dir = mkdtempSync(path.join(tmpdir(), 'betar-fake-chatgpt-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=chatgpt.com'], { stdio: 'ignore' });
  const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    // gemini.google.com (Settings: Gemini) or chatgpt.com, both mapped here.
    res.end(/gemini\.google\.com/.test(req.headers.host || '') ? GEMINI_PAGE : PAGE(mode));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => server.close() };
}
