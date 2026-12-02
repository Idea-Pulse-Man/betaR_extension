/**
 * betaR — the upload key (Alt+U; altv's Alt+R): this application's Resume, cover letter and photo
 * put in this page's (frame's) upload boxes now, also boxes that already have a file and pages
 * with a password box (the person asked). Ported from altv's apply-fill.js uploadFiles.
 *
 *   window.__betaRUpload.uploadFiles(files) → { resume, coverLetter, photo, pasted: [kind], buttons: [kind] }
 *     files: { resume, coverLetter, photo: { name, base64, type } | null, resumeText, coverLetterText }
 *
 * A page that wants the Resume (or cover letter) as text ("Paste your resume", a "Résumé" box under a
 * text toolbar) gets it pasted there. Where there is no file box yet, only a "My Computer" / "Upload" /
 * "Browse" button or a "Choose a file or drop it here" area, that button is marked
 * (data-betar-upload="resume" | "coverLetter" | "photo") for the background to press in the page's own
 * world (pressUploadButton), handing the site the file instead of opening the file picker.
 *
 * Put in by the background when the key is pressed; uses no extension APIs.
 */
(() => {
  if (window.__betaRUpload) return;

  const norm = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const OURS = '#betar-application-autofill, #jobmach-application-autofill, #jobstrike-application-autofill';

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /** A Resume file box's title: "Resume", "Résumé" (also e + U+0301), "CV", "Curriculum vitae". */
  const RESUME_FILE = /r[eé]́?sum[eé]|\bcv\b|curriculum/;
  const PHOTO_BOX = /\bphoto(graph)?s?\b|\bpictures?\b|\bhead ?shots?\b|\bprofile (image|pic|picture)\b|\bavatar\b|\bselfie\b|\bportrait\b/;
  const NOT_PHOTO = /\bid\b|identification|identity|licen[cs]e|passport|document|r[eé]́?sum[eé]|\bcv\b|curriculum|cover|transcript|certificate/;
  /** A box for the Resume as text: not a link to it, not the cover letter. */
  const RESUME_BOX = /r[eé]́?sum[eé]|\bcv\b|curriculum vitae/;
  const NOT_RESUME_BOX = /cover|link|url|upload|attach|file|headline|summary of|title/;
  /** A button that opens the file picker: "My Computer", "Upload", "Browse", "Choose file"… (not Google Drive, Dropbox…). */
  const UPLOAD_BUTTON =
    /^(my computer|computer|this (computer|device)|from (my |your )?(computer|device)|local (file|drive|device)|device|upload( (a |your )?(file|resume|cv|cover letter|document|photo))?|browse( files)?|choose (a )?file|select (a )?file|attach( (a )?(file|resume|cv|cover letter))?|add (a )?file|drop or select.*|select or drop.*|click to upload.*)$/;
  const CLOUD = /google drive|dropbox|onedrive|one drive|box\.com|icloud|linkedin|indeed|paste/;
  /** A drop area's words: "Choose a file or drop it here", "Drag and drop your resume here", "Drop or select (.doc / .pdf)". */
  const DROP_ZONE =
    /^((choose|select|browse( for)?|upload|attach|add|click to upload)( (a|an|your|the))? ?(files?|resume|cv|documents?)?( to upload)?,? or (drag( and| &| n)? )?drop\b|(drag( and| &| n)? )?drop (a |an |your |the )?(files?|resume|cv|it|them|documents?)( to upload)? here\b|drag (and|&) drop\b|drop ((a|an|your|the) )?((files?|r[eé]sum[eé]|cv|documents?) )?or (select|browse|choose|upload|click)\b)/;

  /** A file box's words: its name, label, and the small box around it (its field: title, drop area). */
  function fileTitle(el) {
    const parts = [el.name, el.id, el.getAttribute('aria-label'), el.getAttribute('data-qa')];
    if (el.id) parts.push(document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.innerText);
    for (const id of (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)) parts.push(document.getElementById(id)?.innerText);
    let node = el;
    for (let parent = node.parentElement; parent && parent !== document.body && parent.querySelectorAll('input[type=file]').length === 1 && (parent.innerText || '').length < 300; parent = node.parentElement) {
      node = parent;
    }
    parts.push((node.innerText || '').slice(0, 200));
    const prev = node.previousElementSibling;
    if (prev && !prev.querySelector('input[type=file]')) parts.push((prev.innerText || '').slice(-120));
    return norm(parts.filter(Boolean).join(' '));
  }

  /** A box for the applicant's photo: titled so, or taking images only. */
  function isPhotoBox(el, title = fileTitle(el)) {
    if (NOT_PHOTO.test(title)) return false;
    if (PHOTO_BOX.test(title)) return true;
    const accept = (el.getAttribute('accept') || '').toLowerCase();
    return Boolean(accept) && /image|\.jpe?g|\.png|\.gif|\.webp|\.heic/.test(accept) && !/pdf|\.docx?|\.txt|\.rtf|\.odt|application/.test(accept);
  }

  /** Which file a button or box is for, from the nearest words before it: "Cover letter…", "…your resume…", "Photo". */
  function fileKindBefore(el) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    walker.currentNode = el;
    for (let i = 0; i < 80 && walker.previousNode(); i += 1) {
      const text = norm(walker.currentNode.nodeValue);
      if (!text || el.contains(walker.currentNode)) continue;
      if (text.length <= 60 && PHOTO_BOX.test(text) && !NOT_PHOTO.test(text)) return 'photo';
      if (/cover/.test(text)) return 'coverLetter';
      if (RESUME_FILE.test(text)) return 'resume';
    }
    return null;
  }

  function dropZoneFor(kind) {
    const zones = [...document.querySelectorAll('div, section, label, p, span, a, button, [role=button]')].filter((el) => {
      if ((el.textContent || '').length > 400 || !visible(el) || el.closest(OURS)) return false;
      const text = norm(el.innerText || '').replace(/^[^a-z0-9]+/, '');
      return text.length <= 160 && DROP_ZONE.test(text) && !CLOUD.test(text);
    });
    const inner = zones.filter((zone) => !zones.some((other) => other !== zone && zone.contains(other)));
    return inner.find((zone) => fileKindBefore(zone) === kind) ?? null;
  }

  function attach(input, file) {
    const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], file.name, { type: file.type || 'application/pdf' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /** The page's rich-text editors (contenteditable, or an editor in its own frame): { key, body, doc }. */
  function richEditors() {
    const out = [];
    for (const el of document.querySelectorAll('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) {
      if (!visible(el) || el.closest(OURS) || el.parentElement?.closest('[contenteditable]')) continue;
      out.push({ key: el, body: el, doc: document });
    }
    for (const frame of document.querySelectorAll('iframe')) {
      let doc = null;
      try {
        doc = frame.contentDocument;
      } catch {
        doc = null;
      }
      if (!doc?.body || !visible(frame)) continue;
      if (doc.designMode === 'on' || doc.body.isContentEditable) out.push({ key: frame, body: doc.body, doc });
    }
    return out;
  }

  /** An editor's or a text box's own label, not its toolbar's buttons. */
  function labelOf(key) {
    const named = (key.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.innerText || '')
      .join(' ')
      .trim();
    if (named) return named;
    if (key.getAttribute('aria-label')) return key.getAttribute('aria-label');
    if (key.id) {
      const label = document.querySelector(`label[for="${CSS.escape(key.id)}"]`);
      if (label) return label.innerText;
    }
    let node = key;
    for (let depth = 0; depth < 5 && node.parentElement && node.parentElement !== document.body; depth += 1) {
      node = node.parentElement;
      const label = [...node.querySelectorAll('label, legend, [class*="label" i], h1, h2, h3, h4, h5, h6')].find(
        (l) => !l.contains(key) && !l.closest('[role=toolbar], [class*="toolbar" i]') && norm(l.innerText),
      );
      if (label) return label.innerText;
    }
    return key.getAttribute('placeholder') || key.name || '';
  }

  function setRich(editor, text) {
    const { body, doc } = editor;
    body.focus();
    const selection = doc.getSelection();
    const range = doc.createRange();
    range.selectNodeContents(body);
    selection.removeAllRanges();
    selection.addRange(range);
    const html = String(text)
      .split('\n')
      .map((line) => line.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]))
      .join('<br>');
    let ok = false;
    try {
      ok = doc.execCommand('insertHTML', false, html);
    } catch {
      ok = false;
    }
    if (!ok || !norm(body.innerText)) body.innerHTML = html;
    body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    body.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function setText(box, text) {
    const proto = box.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function uploadFiles(files) {
    const out = { resume: false, coverLetter: false, photo: false, pasted: [], buttons: [] };
    for (const el of [...document.querySelectorAll('input[type=file]')].filter((input) => !input.disabled && !input.closest(OURS))) {
      const title = fileTitle(el);
      const kind = isPhotoBox(el, title) ? 'photo' : /cover/.test(title) ? 'coverLetter' : RESUME_FILE.test(title) ? 'resume' : fileKindBefore(el) ?? (out.resume ? null : 'resume');
      const file = kind && files[kind];
      if (!file || out[kind]) continue;
      attach(el, file);
      out[kind] = true;
    }
    // No file box for it, but a box that wants it as text: pasted there.
    for (const kind of ['resume', 'coverLetter']) {
      if (out[kind]) continue;
      const text = kind === 'resume' ? files.resumeText : files.coverLetterText;
      if (!text) continue;
      const wants = (label) => {
        const own = norm(label);
        return kind === 'resume' ? RESUME_BOX.test(own) && !NOT_RESUME_BOX.test(own) : /cover[\s_-]*letter/.test(own);
      };
      const editor = richEditors().find((e) => wants(labelOf(e.key)));
      const box = editor ? null : [...document.querySelectorAll('textarea')].find((t) => visible(t) && !t.closest(OURS) && wants(labelOf(t)));
      if (editor) setRich(editor, text);
      else if (box) setText(box, text);
      else continue;
      out[kind] = true;
      out.pasted.push(kind);
    }
    for (const el of document.querySelectorAll('[data-betar-upload]')) el.removeAttribute('data-betar-upload');
    for (const kind of ['resume', 'coverLetter', 'photo']) {
      if (out[kind] || !files[kind]) continue;
      const button =
        [...document.querySelectorAll('button, a, [role=button], label, [tabindex]')].find((b) => {
          const text = norm(b.innerText || b.getAttribute('aria-label') || '').replace(/^[^a-z0-9]+/, '');
          return visible(b) && !b.closest(OURS) && text.length <= 60 && UPLOAD_BUTTON.test(text) && !CLOUD.test(text) && fileKindBefore(b) === kind;
        }) || dropZoneFor(kind);
      if (button) {
        button.setAttribute('data-betar-upload', kind);
        out.buttons.push(kind);
      }
    }
    return out;
  }

  window.__betaRUpload = { uploadFiles };
})();
