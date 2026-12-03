// Side-effect imports — each module registers its BullMQ Worker on import.
// Music has no worker: the shade is manual-fill only (Spotify Web API
// restricted /v1/playlists/* for new apps — see docs/PRODUCT.md §5.1).
import './letterboxdFetch.worker.js';
import './goodreadsFetch.worker.js';
import './embeddingGenerate.worker.js';
import './guestCleanup.worker.js';
import './bumpExpiry.worker.js';
import './rarity.worker.js';
import './catalogEnrich.worker.js';
import './catalog.worker.js';
import './instagramWatch.worker.js';
