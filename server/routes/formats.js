// Script formats: a structure plus examples that a script can be blended into.
import { all, one, run, now } from '../db.js';
import { fail, text } from '../http.js';
import { requireUser, requireAdmin, publicUser, isAdmin } from '../auth.js';
import { videoLink } from '../links.js';
import { generateJson } from '../gemini.js';
import * as P from '../prompts.js';
import { cleanScope } from '../platforms.js';

const canEdit = (user, format) => format.created_by === user.id || publicUser(user).permissions.manageLibrary;

/** A format the person is allowed to use, or undefined. */
export const findFormat = (user, id) =>
  one(`SELECT * FROM formats WHERE id = ? ${isAdmin(user) ? '' : `AND visibility = 'global'`}`, Number(id));

const MAX_FRAME_BYTES = 1_200_000;

/** Checks the frames the browser sent: 3 to 5 real pictures, as data addresses. */
function readFrames(value) {
  if (!Array.isArray(value)) return null;
  if (value.length < 3 || value.length > 5) fail(400, 'Share 3 to 5 frames from the video.');
  return value.map((v) => {
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
    if (!m) fail(400, 'Frames must be PNG, JPG or WebP pictures.');
    const bytes = Buffer.from(m[2], 'base64');
    if (bytes.length > MAX_FRAME_BYTES) fail(413, 'One frame is too large. Use smaller pictures.');
    const head = bytes.subarray(0, 12).toString('latin1');
    const real = head.startsWith('\x89PNG') || head.startsWith('\xff\xd8\xff') || (head.startsWith('RIFF') && head.slice(8) === 'WEBP');
    if (!real) fail(400, 'One of the files is not a picture.');
    return { type: m[1], data: m[2], url: `data:${m[1]};base64,${m[2]}` };
  });
}

function readBody(body, { hadFrames = false } = {}) {
  const frames = readFrames(body.frames);
  const format = {
    name: text(body.name, 'Format name', { max: 60 }),
    story: typeof body.story === 'string' ? body.story.trim() : '',
    description: typeof body.description === 'string' ? body.description.trim() : '',
    example: typeof body.example === 'string' ? body.example.trim() : '',
    reference_url: videoLink(body.reference_url),
    visibility: body.visibility,
    frames,
    cover: Math.max(0, Math.floor(Number(body.cover)) || 0),
    platform: cleanScope(body.platform),
  };
  if (!['global', 'admin'].includes(format.visibility)) fail(400, 'Choose who this format is for.');
  if (format.story.length > 4000) fail(400, 'Keep the explanation under 4,000 characters.');
  if (format.description.length > 2000) fail(400, 'Keep the description under 2,000 characters.');
  if (format.example.length > 20000) fail(400, 'Keep the examples under 20,000 characters.');
  if (frames || hadFrames) {
    if (format.story.length < 30) fail(400, 'Explain the format in a few sentences so it can be read properly.');
  } else if (format.example.length < 40) {
    fail(400, 'Share 3 to 5 frames with an explanation, or add an example script.');
  }
  return format;
}

/** Reads the frames and the explanation together and returns the blueprint. */
async function analyse(f) {
  try {
    const { data } = await generateJson({
      system: P.formatSystem,
      prompt: P.formatPrompt({ name: f.name, story: f.story, example: f.example }),
      schema: P.formatSchema,
      images: f.frames.map((x) => ({ mimeType: x.type, data: x.data })),
      temperature: 0.3,
      deadline: 120_000,
    });
    return data;
  } catch (err) {
    console.error('Format analysis failed:', err.message);
    return fail(502, 'The frames could not be read right now. Try again in a minute.');
  }
}

export default function (router) {
  router.get('/api/formats', requireUser, ({ user }) => {
    const admin = isAdmin(user);
    const rows = all(`SELECT * FROM formats ${admin ? '' : `WHERE visibility = 'global'`} ORDER BY name COLLATE NOCASE`);
    return {
      // End users pick a format by name; the saved examples stay with the admins.
      formats: rows.map((f) =>
        admin
          ? { ...f, frames: undefined, frame_count: JSON.parse(f.frames || '[]').length, blueprint: f.blueprint ? JSON.parse(f.blueprint) : null, canEdit: canEdit(user, f) }
          : { id: f.id, name: f.name, description: f.description, reference_url: f.reference_url, platform: f.platform }
      ),
    };
  });

  router.post('/api/formats', requireAdmin, async ({ user, body }) => {
    const f = readBody(body);
    if (one('SELECT 1 FROM formats WHERE name = ? COLLATE NOCASE', f.name)) fail(409, 'A format with this name already exists.');
    let blueprint = '';
    if (f.frames) {
      const b = await analyse(f);
      blueprint = JSON.stringify(b);
      f.description = [P.blueprintNotes(b), f.description].filter(Boolean).join('\n').slice(0, 4000);
      if (f.example.length < 40) f.example = b.example_script;
    }
    run(
      `INSERT INTO formats (name, description, example, reference_url, visibility, story, frames, blueprint, cover, platform, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      f.name, f.description, f.example, f.reference_url, f.visibility, f.story, JSON.stringify((f.frames || []).map((x) => x.url)), blueprint, Math.min(f.cover, Math.max(0, (f.frames || []).length - 1)), f.platform, user.id, now(), now()
    );
    return { ok: true };
  });

  router.patch('/api/formats/:id', requireAdmin, async ({ user, params, body }) => {
    const current = findFormat(user, params.id);
    if (!current) fail(404, 'Format not found.');
    if (!canEdit(user, current)) fail(403, 'You can only change formats you added.');
    const f = readBody(body, { hadFrames: !!current.blueprint });
    if (one('SELECT 1 FROM formats WHERE name = ? COLLATE NOCASE AND id <> ?', f.name, current.id)) {
      fail(409, 'A format with this name already exists.');
    }
    let { frames, blueprint } = current;
    // Read again only when new frames came, or the explanation changed.
    if (f.frames || (current.blueprint && f.story !== current.story)) {
      const keep = f.frames || JSON.parse(current.frames || '[]').map((url) => {
        const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(url);
        return { type: m[1], data: m[2], url };
      });
      f.frames = keep;
      const b = await analyse(f);
      blueprint = JSON.stringify(b);
      frames = JSON.stringify(keep.map((x) => x.url));
      f.description = P.blueprintNotes(b).slice(0, 4000);
      if (f.example.length < 40) f.example = b.example_script;
    } else if (current.blueprint) {
      f.description = current.description; // the notes come from the reading, not from the form
    }
    run(
      `UPDATE formats SET name = ?, description = ?, example = ?, reference_url = ?, visibility = ?, story = ?, frames = ?, blueprint = ?, cover = ?, platform = ?, updated_at = ? WHERE id = ?`,
      f.name, f.description, f.example, f.reference_url, f.visibility, f.story, frames, blueprint, Math.min(f.cover, Math.max(0, JSON.parse(frames || '[]').length - 1)), f.platform, now(), current.id
    );
    return { ok: true };
  });

  router.get('/api/formats/:id/frame/:n', requireAdmin, ({ res, user, params }) => {
    const current = findFormat(user, params.id);
    const url = current && JSON.parse(current.frames || '[]')[Number(params.n)];
    const m = url && /^data:(image\/[a-z]+);base64,(.*)$/.exec(url);
    if (!m) fail(404, 'Frame not found.');
    res.writeHead(200, { 'content-type': m[1], 'cache-control': 'private, max-age=3600' });
    res.end(Buffer.from(m[2], 'base64'));
  });

  router.del('/api/formats/:id', requireAdmin, ({ user, params }) => {
    const current = findFormat(user, params.id);
    if (!current) fail(404, 'Format not found.');
    if (!canEdit(user, current)) fail(403, 'You can only delete formats you added.');
    run('DELETE FROM formats WHERE id = ?', current.id);
    return { ok: true };
  });
}
