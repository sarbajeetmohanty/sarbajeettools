// Admin: script formats that new scripts are blended into.
import { $, api, html, mount, modal, onSubmit, guard, toast, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { watchButton } from '../video.js';

export async function formats(page, ctx) {
  let list = [];

  const load = async () => {
    list = (await api('/formats')).formats;
    if (!ctx.alive()) return;
    mount(page, html`
      <div class="page-head"><h1>Formats</h1><button class="btn accent" data-new>${icon('add')}Add format</button></div>
      ${list.length
        ? html`<div class="grid-2">${list.map((f) => html`<article class="card format-card" data-id="${f.id}">
            <div class="row between"><h3>${f.name}</h3><span class="row"><span class="chip">${f.platform && f.platform !== 'all' ? f.platform : 'Both platforms'}</span><span class="chip ${f.visibility === 'global' ? 'green' : 'blue'}">${f.visibility === 'global' ? 'Everyone' : 'Admins only'}</span></span></div>
            ${f.frame_count ? html`<img class="format-cover" src="/api/formats/${f.id}/frame/${f.cover || 0}" alt="Cover of ${f.name}" loading="lazy">
              <div class="frame-strip small">${Array.from({ length: f.frame_count }, (_, i) => i).filter((i) => i !== (f.cover || 0)).map((i) => html`<img src="/api/formats/${f.id}/frame/${i}" alt="Frame ${i + 1} of ${f.name}" loading="lazy">`)}</div>` : ''}
            ${f.blueprint ? html`<p class="layout-line"><b>Layout</b> ${f.blueprint.layout}</p>
              <ol class="beat-list">${f.blueprint.beats.map((b) => html`<li><b>${b.name}</b><span>${b.what_happens}</span></li>`)}</ol>`
              : html`${f.description ? html`<p class="muted clamp">${f.description}</p>` : ''}<p class="example clamp" dir="auto">${f.example}</p>`}
            ${f.reference_url ? watchButton(f.reference_url) : ''}
            ${f.canEdit ? html`<div class="row end"><button class="btn small danger" data-remove>Delete</button><button class="btn small" data-edit>Edit</button></div>` : ''}
          </article>`)}</div>`
        : html`<div class="card empty"><h3>Add your first format</h3><p>Name it, explain it, and share 3 to 5 frames from the video. It is read once, then new scripts follow it.</p>
            <button class="btn accent large" data-new>Add format</button></div>`}`);
  };

  // Shrinks a picture to a size that is easy to send and still readable.
  const shrink = (file) =>
    new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 900 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture.')); };
      img.src = url;
    });

  const editor = (format) => {
    let frames = null; // new frames picked in this window; null keeps the saved ones
    return modal(
      html`<h2>${format ? 'Edit format' : 'Add a format'}</h2>
        <form class="stack">
          <label class="field">Name<input name="name" required maxlength="60" value="${format?.name || ''}" placeholder="Example: Podcast split screen"></label>
          <label class="field">Explain the format in detail
            <textarea name="story" maxlength="4000" style="min-height:150px"
              placeholder="What is on the screen (for example: top half the host, bottom half a screen recording), how the video starts, how it moves, how the speaker talks, what text appears, and when it ends.">${format?.story || ''}</textarea></label>
          <div class="field"><span>3 to 5 frames from the video</span>
            ${format?.frame_count ? html`<div class="cover-pick" id="saved-frames">${Array.from({ length: format.frame_count }, (_, i) => html`<label><input type="radio" name="cover" value="${i}" ${i === (format.cover || 0) ? 'checked' : ''}><img src="/api/formats/${format.id}/frame/${i}" alt="Saved frame ${i + 1}"><span>Cover</span></label>`)}</div>` : ''}
            <input type="file" name="frame_files" accept="image/png,image/jpeg,image/webp" multiple>
            <div class="cover-pick" id="frame-preview"></div>
            <small class="muted" id="frame-note">${format?.frame_count ? 'Tap a saved frame to make it the cover, or pick new frames to replace them.' : 'Pick the frames in the order they appear, for example the start, middle and end. Then tap the one that should be the cover.'}</small>
          </div>
          <label class="field">Example script (optional)<textarea name="example" maxlength="20000" style="min-height:90px"
            placeholder="If you already have a script in this format, paste it. Otherwise one is written from the frames.">${format?.example && !format?.blueprint ? format.example : ''}</textarea></label>
          <label class="field">Reference video link (optional)<input name="reference_url" maxlength="500" value="${format?.reference_url || ''}" placeholder="https://www.instagram.com/reel/…"></label>
          <fieldset class="pills"><legend>Which platform is it for?</legend><label><input type="radio" name="platform" value="all" ${(format?.platform || 'all') === 'all' ? 'checked' : ''}><span>Both</span></label><label><input type="radio" name="platform" value="Instagram Reels" ${(format?.platform || 'all') === 'Instagram Reels' ? 'checked' : ''}><span>Instagram Reels</span></label><label><input type="radio" name="platform" value="YouTube Shorts" ${(format?.platform || 'all') === 'YouTube Shorts' ? 'checked' : ''}><span>YouTube Shorts</span></label></fieldset>
          <fieldset class="pills"><legend>Who is it for?</legend>
            <label><input type="radio" name="visibility" value="global" required ${format?.visibility === 'global' ? 'checked' : ''}><span>Everyone</span></label>
            <label><input type="radio" name="visibility" value="admin" ${format?.visibility === 'admin' ? 'checked' : ''}><span>Admins only</span></label>
          </fieldset>
          <div class="row end"><button class="btn accent" type="submit">Save and read the format</button></div>
        </form>`,
      (dialog, close) => {
        const note = $('#frame-note', dialog);
        const preview = $('#frame-preview', dialog);
        const save = $('button[type=submit]', dialog);
        $('input[type=file]', dialog).addEventListener('change', async (e) => {
          const files = [...e.target.files];
          frames = null;
          preview.replaceChildren();
          const savedFrames = $('#saved-frames', dialog);
          if (savedFrames) savedFrames.hidden = false;
          if (!files.length) return;
          if (files.length < 3 || files.length > 5) {
            note.textContent = `You picked ${files.length}. Pick 3 to 5 frames.`;
            return;
          }
          try {
            frames = await Promise.all(files.map(shrink));
            const saved = $('#saved-frames', dialog);
            if (saved) saved.hidden = true;
            frames.forEach((url, i) => {
              const label = document.createElement('label');
              const radio = document.createElement('input');
              radio.type = 'radio';
              radio.name = 'cover';
              radio.value = String(i);
              radio.checked = i === 0;
              const img = document.createElement('img');
              img.src = url;
              img.alt = `Frame ${i + 1}`;
              const tag = document.createElement('span');
              tag.textContent = 'Cover';
              label.append(radio, img, tag);
              preview.append(label);
            });
            note.textContent = `${frames.length} frames ready. Tap the one that should be the cover.`;
          } catch (err) {
            note.textContent = err.message;
          }
        });
        onSubmit($('form', dialog), async (values) => {
          const picked = $('input[type=file]', dialog).files.length;
          if (picked && !frames) throw new Error('Pick 3 to 5 frames, or clear the selection.');
          const reading = !!frames || (format?.blueprint && values.story !== format.story);
          if (reading) save.textContent = 'Reading your frames…';
          try {
            const { frame_files, ...rest } = values;
            await api(format ? `/formats/${format.id}` : '/formats', { method: format ? 'PATCH' : 'POST', body: { ...rest, frames } });
          } finally {
            save.textContent = 'Save and read the format';
          }
          close();
          toast('Format saved');
          await load();
        });
      },
      { wide: true }
    );
  };

  page.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if ('new' in button.dataset) return editor();
    const format = list.find((f) => String(f.id) === button.closest('[data-id]')?.dataset.id);
    if (!format) return;
    if ('edit' in button.dataset) return editor(format);
    if ('remove' in button.dataset && (await confirmDialog(`Delete “${format.name}”?`, 'Past scripts stay. New ones can no longer use it.', 'Delete'))) {
      guard(async () => {
        await api(`/formats/${format.id}`, { method: 'DELETE' });
        toast('Format deleted');
        await load();
      });
    }
  });

  await load();
}
