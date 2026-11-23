// 006 — Events v3 (spec §13, Phase 8). Idempotent.
//   1. Event types get a shade: Music → music, Film & Art → film, Books → books, others → other.
//   2. Events get origin 'admin' (existing status published/cancelled is kept).
//   3. `interested` lists move to EventGoing, one row per person for the event's IST start date.
//   4. The saved venues library is filled from existing events' venues (same name within 50 m
//      counts as one), and each event is linked to its venue.
import mongoose from 'mongoose';
import EventType, { defaultShadeFor } from '../../models/EventType.js';
import Event from '../../models/Event.js';
import EventGoing from '../../models/EventGoing.js';
import Venue, { venueKey } from '../../models/Venue.js';
import { dayKey } from '../../services/events/time.js';

const migration006 = async () => {
  await Promise.all([EventType.syncIndexes(), Event.syncIndexes(), EventGoing.syncIndexes()]);
  await Venue.syncIndexes();

  let shaded = 0;
  for (const type of await EventType.find({ shade: { $exists: false } })
    .select('slug')
    .lean()) {
    await EventType.collection.updateOne(
      { _id: type._id },
      { $set: { shade: defaultShadeFor(type.slug) } },
    );
    shaded += 1;
  }

  const raw = mongoose.connection.db.collection('events');
  const origin = await raw.updateMany(
    { origin: { $exists: false } },
    { $set: { origin: 'admin', exceptions: [], recurrence: null } },
  );

  let going = 0;
  for await (const event of raw.find({ interested: { $exists: true } })) {
    const date = dayKey(event.startsAt);
    for (const userId of event.interested || []) {
      const r = await EventGoing.updateOne(
        { eventId: event._id, userId, date },
        { $setOnInsert: { eventId: event._id, userId, date } },
        { upsert: true },
      );
      going += r.upsertedCount;
    }
    await raw.updateOne({ _id: event._id }, { $unset: { interested: '' } });
  }

  let venues = 0;
  for await (const event of raw.find({ venue: null })) {
    const coordinates = event.location?.coordinates;
    if (!event.venueName || !Array.isArray(coordinates)) continue;
    let venue = await Venue.findOne({
      nameKey: venueKey(event.venueName),
      location: { $geoWithin: { $centerSphere: [coordinates, 50 / 6_378_100] } }, // 50 m, no index needed
    });
    if (!venue) {
      venue = await Venue.create({
        name: event.venueName,
        area: event.area || 'Delhi',
        location: { type: 'Point', coordinates },
        source: 'import',
        createdBy: event.createdBy || null,
      });
      venues += 1;
    }
    await raw.updateOne({ _id: event._id }, { $set: { venue: venue._id } });
  }

  console.log(
    `  ${shaded} event type(s) given a shade; ${origin.modifiedCount} event(s) marked origin admin; ` +
      `${going} going row(s) moved; ${venues} saved venue(s) created`,
  );
};

export default migration006;
