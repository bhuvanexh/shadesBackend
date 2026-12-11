// The small form of an organising group carried on every event (Phase 11): only while the group
// is live. A pending (suggested) or hidden group isn't shown. Kept apart from groups.service so
// the event queries can use it without an import cycle.

export const GROUP_POPULATE = 'name slug emoji color status links logoHash';

export const groupSummary = (g) =>
  g && typeof g === 'object' && g.status === 'active'
    ? {
        slug: g.slug,
        name: g.name,
        emoji: g.emoji,
        color: g.color,
        // The logo's hash, or '' (the page builds /groups/<slug>/logo?v=<hash>; Phase 39).
        logoHash: g.logoHash || '',
        // Where to join officially (the "I'm in" box shows them, Phase 28); public like the group page.
        links: {
          instagram: g.links?.instagram || '',
          whatsapp: g.links?.whatsapp || '',
          website: g.links?.website || '',
        },
      }
    : null;
