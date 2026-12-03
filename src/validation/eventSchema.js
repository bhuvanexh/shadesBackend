import Joi from 'joi';
import { WINDOWS } from '../services/events/time.js';
import { EVENT_SHADES } from '../models/EventType.js';
import { placeFields } from './venueSchema.js';
import { suggestedGroupSchema } from './groupSchema.js';

const objectId = Joi.string().hex().length(24);
const dayKey = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const url = Joi.string()
  .trim()
  .uri({ scheme: ['http', 'https'] })
  .max(500);

export const eventListSchema = Joi.object({
  window: Joi.string().valid(...WINDOWS),
  from: Joi.date().iso(),
  to: Joi.date().iso(),
  type: objectId,
  shade: Joi.string().valid(...EVENT_SHADES),
}).oxor('window', 'from');

// A venue typed in (Phase 15): name, full address and area are always required. A point (pin or
// Google Maps link) and one of our areas (areaKey) are optional extras; an event without a point is
// placed on the map by an admin before it is approved.
const place = Joi.object({
  ...placeFields,
  name: placeFields.name.required(),
  // Submissions must give an address and an area; for an admin they are the fallback when no spot
  // is set. The service enforces which (resolveVenueInput), so the schema only bounds them.
  address: Joi.string().trim().max(300).allow(''),
  area: placeFields.area.allow(''),
}).and('lng', 'lat');

const fields = {
  title: Joi.string().trim().min(3).max(120),
  description: Joi.string().trim().max(3000).allow(''),
  type: objectId,
  startsAt: Joi.date().iso(),
  endsAt: Joi.date().iso(),
  venueId: objectId,
  place,
  price: Joi.object({
    kind: Joi.string().valid('free', 'paid', 'unknown').required(),
    amountInr: Joi.number().min(0).max(1_000_000).allow(null),
    note: Joi.string().trim().max(80).allow(''),
  }),
  sourceUrl: url.allow(''),
  // The organising group (Phase 11); null clears it.
  group: objectId.allow(null),
};

const recurrence = Joi.object({
  weekdays: Joi.array()
    .items(Joi.number().integer().min(0).max(6))
    .min(1)
    .max(7)
    .unique()
    .required(),
  until: dayKey.allow(null),
}).allow(null);

/** Admin create: published straight away unless saved as a draft. */
export const adminEventCreateSchema = Joi.object({
  ...fields,
  title: fields.title.required(),
  type: fields.type.required(),
  startsAt: fields.startsAt.required(),
  endsAt: fields.endsAt.required(),
  recurrence,
  saveVenue: Joi.boolean().default(true),
  status: Joi.string().valid('draft', 'published').default('published'),
}).or('venueId', 'place'); // a listed venue may come with the typed address

export const adminEventUpdateSchema = Joi.object({
  ...fields,
  recurrence,
  saveVenue: Joi.boolean(),
}).min(1);

export const approveSchema = Joi.object({
  edits: adminEventUpdateSchema.optional(),
  saveVenue: Joi.boolean().default(false),
});

export const rejectSchema = Joi.object({
  reason: Joi.string().trim().min(3).max(300).required(),
});

export const exceptionSchema = Joi.object({ date: dayKey.required() });

export const adminEventListSchema = Joi.object({
  status: Joi.string().valid('draft', 'published', 'rejected', 'cancelled'),
  origin: Joi.string().valid('admin', 'submission', 'import', 'ai'),
  type: objectId,
  q: Joi.string().trim().max(80).allow(''),
  when: Joi.string().valid('upcoming', 'past', 'all').default('upcoming'),
  page: Joi.number().integer().min(1).max(500).default(1),
});

/** Public submission (spec §13): one-off events only; a source link is required. */
export const submissionSchema = Joi.object({
  ...fields,
  title: fields.title.required(),
  type: fields.type.required(),
  startsAt: fields.startsAt.required(),
  endsAt: fields.endsAt.required(),
  price: fields.price.required(),
  sourceUrl: url.required(),
  note: Joi.string().trim().max(500).allow(''),
  // Pick an organising group, or suggest a new one (reviewed with the event).
  newGroup: suggestedGroupSchema,
})
  .or('venueId', 'place') // a listed venue may come with the typed address
  .oxor('group', 'newGroup');

export const eventTypeCreateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(50).required(),
  slug: Joi.string()
    .trim()
    .lowercase()
    .pattern(/^[a-z0-9-]+$/)
    .max(50),
  emoji: Joi.string().trim().max(8),
  color: Joi.string().pattern(/^#[0-9a-fA-F]{6}$/),
  shade: Joi.string()
    .valid(...EVENT_SHADES)
    .default('other'),
  sortOrder: Joi.number().integer().min(0).max(10_000),
});

export const eventTypeUpdateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(50),
  emoji: Joi.string().trim().max(8),
  color: Joi.string().pattern(/^#[0-9a-fA-F]{6}$/),
  shade: Joi.string().valid(...EVENT_SHADES),
  active: Joi.boolean(),
  sortOrder: Joi.number().integer().min(0).max(10_000),
}).min(1);
