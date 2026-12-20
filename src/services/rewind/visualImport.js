import RewindCard from '../../models/RewindCard.js';
import { getGiphy, giphyConfigured, resolveCommons } from './media.js';
import {
  QUIET_TYPES,
  checkParams,
  giphyIdFrom,
  templateFor,
  visualsFileSchema,
  youtubeId,
} from './visuals.js';

// Rewind visuals (Phase 44): build a card's visual from a visuals-file entry or an admin edit, and
// import a whole visuals file. Images are checked against the providers (the Commons licence comes
// from Commons, not from the draft).

/** Check a visuals file → { ok, value, errors } */
export const checkVisualsFile = (raw) => {
  const { value, error } = visualsFileSchema.validate(raw, { abortEarly: false });
  if (error) return { ok: false, value: null, errors: error.details.map((d) => d.message) };
  const seen = new Set();
  const errors = [];
  for (const c of value.cards) {
    if (seen.has(c.id)) errors.push(`"${c.id}" appears twice`);
    seen.add(c.id);
  }
  return errors.length ? { ok: false, value: null, errors } : { ok: true, value, errors: [] };
};

/**
 * The visual for one card.
 * spec: { template, params, commonsUrl, giphyUrl | giphyId, youtubeUrl, giphyQuery, note }
 * → { visual, warnings } (an image that can't be used is dropped with a warning, not an error)
 */
export const buildVisual = async (cardType, spec, { resolve = true } = {}) => {
  const warnings = [];
  const template = templateFor(cardType, spec.template);
  if (template !== spec.template) warnings.push(`${spec.template} → remember (a ${cardType} card)`);
  const params = checkParams(template, spec.params);
  if (!params.ok) throw Object.assign(new Error(params.error), { status: 400 });
  const quiet = QUIET_TYPES.includes(cardType);

  let image = null;
  if (!quiet && resolve) {
    const gifId = spec.giphyId || (spec.giphyUrl && giphyIdFrom(spec.giphyUrl));
    const tries = [];
    if (gifId) tries.push(() => getGiphy(gifId));
    if (spec.commonsUrl) tries.push(() => resolveCommons(spec.commonsUrl));
    // Meme cards lead with the GIF; every other card with the photo.
    if (template !== 'sticker') tries.reverse();
    for (const attempt of tries) {
      try {
        image = await attempt();
        break;
      } catch (err) {
        warnings.push(err.message);
      }
    }
    if (gifId && !giphyConfigured()) warnings.push('GIF skipped: GIPHY_API_KEY is not set');
  }
  const yt = !quiet && spec.youtubeUrl ? youtubeId(spec.youtubeUrl) : null;
  if (spec.youtubeUrl && !quiet && !yt) warnings.push('That YouTube link has no video id');
  return {
    visual: {
      template,
      params: params.value,
      image,
      youtubeId: yt,
      giphyQuery: quiet ? '' : spec.giphyQuery || '',
      note: spec.note || '',
    },
    warnings,
  };
};

/** A visuals-file entry → the spec buildVisual takes. */
const specFromEntry = (e) => ({
  template: e.template,
  params: e.params,
  commonsUrl: e.commons?.url || null,
  giphyUrl: e.giphy?.url || null,
  youtubeUrl: e.youtube || null,
  giphyQuery: e.giphy?.query || '',
  note: e.note || '',
});

/**
 * Import a checked visuals file. Cards whose visual an admin edited are kept as they are.
 * → { set, kept: [id], missing: [id], failed: [{ id, error }], warnings: [{ id, warning }] }
 */
export const importVisuals = async (value, { apply = false, resolve = true } = {}) => {
  const report = { set: 0, kept: [], missing: [], failed: [], warnings: [] };
  for (const entry of value.cards) {
    const card = await RewindCard.findOne({ cardId: entry.id });
    if (!card) {
      report.missing.push(entry.id);
      continue;
    }
    if (card.visualEdited) {
      report.kept.push(entry.id);
      continue;
    }
    try {
      const { visual, warnings } = await buildVisual(card.type, specFromEntry(entry), { resolve });
      for (const w of warnings) report.warnings.push({ id: entry.id, warning: w });
      report.set += 1;
      if (apply) {
        card.visual = visual;
        await card.save();
      }
    } catch (err) {
      report.failed.push({ id: entry.id, error: err.message });
    }
  }
  return report;
};
