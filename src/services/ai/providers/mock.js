// Development and tests only (AI_PROVIDER_MOCK=true, refused in production): answers from a canned
// responder instead of a real provider. Tests swap the responder with setMockResponder().

const defaultResponder = ({ prompt }) => {
  const caption = (prompt.split('CAPTION:\n')[1] || '').trim();
  if (!caption || /recap|thank you for coming/i.test(caption))
    return { post_kind: 'recap', events: [] };
  return {
    post_kind: 'announcement',
    events: [
      {
        kind: 'announcement',
        title: caption.split('\n')[0].slice(0, 80) || 'Mock event',
        summary: 'Mock draft from the development AI.',
        type: 'Games',
        date: null,
        start_time: null,
        end_time: null,
        repeat: 'once',
        until: null,
        venue_name: null,
        address: null,
        area: null,
        city: null,
        price_text: null,
        how_to_join: null,
        teaser_note: null,
        missing: ['date', 'start_time', 'venue_name'],
        confidence: { date: 0, venue: 0 },
        evidence: 'mock',
      },
    ],
  };
};

let responder = defaultResponder;
export const setMockResponder = (fn) => {
  responder = fn || defaultResponder;
};

export const mockClient = () => ({
  id: 'mock',
  label: 'Mock AI',
  type: 'mock',
  modelFor: () => 'mock-1',
  async generate(request) {
    const out = await responder(request);
    return { text: typeof out === 'string' ? out : JSON.stringify(out), model: 'mock-1', promptTokens: 100, outputTokens: 50 };
  },
  async listModels() {
    return ['mock-1'];
  },
});
