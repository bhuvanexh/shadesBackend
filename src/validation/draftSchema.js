import Joi from 'joi';
import { REJECT_REASONS } from '../models/EventDraft.js';
import { AI_PROVIDER_TYPES } from '../models/AiProvider.js';
import { adminEventCreateSchema } from './eventSchema.js';

// AI drafts and AI providers (Phase 31).

const objectId = Joi.string().hex().length(24);
const dayKey = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/);
// ~3 MB per image after base64; the frontend shrinks screenshots well below this.
const image = Joi.object({
  mimeType: Joi.string().valid('image/jpeg', 'image/png', 'image/webp').required(),
  base64: Joi.string().base64().max(4_200_000).required(),
});

export const fromPostSchema = Joi.object({
  caption: Joi.string().trim().max(5000).allow(''),
  permalink: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(500).allow(''),
  handle: Joi.string().trim().max(60).allow(''),
  group: objectId.allow(null, ''),
  postedAt: Joi.date().iso().allow(null),
  images: Joi.array().items(image).max(6).default([]),
}).custom((v, h) =>
  v.caption || v.images.length || v.permalink
    ? v
    : h.message('Paste the post link, the caption or a screenshot'),
);

export const rerunSchema = Joi.object({
  providerId: objectId.allow(null),
  images: Joi.array().items(image).max(6).default([]),
});

export const draftListSchema = Joi.object({
  tab: Joi.string()
    .valid('ready', 'incomplete', 'duplicates', 'published', 'rejected')
    .default('ready'),
  page: Joi.number().integer().min(1).max(500).default(1),
  post: objectId,
});

export const postListSchema = Joi.object({
  page: Joi.number().integer().min(1).max(500).default(1),
});

export const draftUpdateSchema = Joi.object({
  title: Joi.string().trim().max(120).allow(''),
  description: Joi.string().trim().max(3000).allow(''),
  type: objectId.allow(null),
  group: objectId.allow(null),
  date: dayKey.allow(null),
  start: hhmm.allow(null),
  end: hhmm.allow(null),
  recurrence: Joi.object({
    weekdays: Joi.array().items(Joi.number().integer().min(0).max(6)).min(1).max(7).unique(),
    until: dayKey.allow(null),
  }).allow(null),
  venueName: Joi.string().trim().max(150).allow(''),
  address: Joi.string().trim().max(300).allow(''),
  area: Joi.string().trim().max(120).allow(''),
  price: Joi.object({
    kind: Joi.string().valid('free', 'paid', 'unknown').required(),
    amountInr: Joi.number().min(0).max(1_000_000).allow(null),
    note: Joi.string().trim().max(80).allow(''),
  }),
  sourceUrl: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(500).allow(''),
}).min(1);

export const draftRejectSchema = Joi.object({
  reason: Joi.string()
    .valid(...REJECT_REASONS)
    .required(),
  note: Joi.string().trim().max(300).allow(''),
});

// Publishing sends the same body as Admin → Add an event (always published).
export const draftPublishSchema = adminEventCreateSchema.fork(['status'], (s) => s.strip());

// ── Providers ──

const providerFields = {
  type: Joi.string().valid(...AI_PROVIDER_TYPES),
  label: Joi.string().trim().min(2).max(40),
  apiKey: Joi.string().trim().min(8).max(400),
  baseUrl: Joi.string().trim().uri({ scheme: ['https', 'http'] }).max(300).allow(''),
  model: Joi.string().trim().min(2).max(120),
  visionModel: Joi.string().trim().max(120).allow(''),
  enabled: Joi.boolean(),
  dailyCap: Joi.number().integer().min(0).max(100_000),
};

export const providerCreateSchema = Joi.object({
  ...providerFields,
  type: providerFields.type.required(),
  label: providerFields.label.required(),
  apiKey: providerFields.apiKey.required(),
  model: providerFields.model.required(),
}); // a custom provider's base URL is required in the service

export const providerUpdateSchema = Joi.object({
  ...providerFields,
  type: Joi.forbidden(),
}).min(1);

export const providerOrderSchema = Joi.object({
  ids: Joi.array().items(objectId).min(1).max(50).unique().required(),
});

export const usageSchema = Joi.object({
  days: Joi.number().integer().min(1).max(31).default(7),
});
