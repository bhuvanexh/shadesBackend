import mongoose from 'mongoose';

// Change an existing TTL index in place; creating a model index cannot update its options.
export default async function migration008() {
  const db = mongoose.connection.db;
  const collections = await db.listCollections({ name: 'starmarks' }).toArray();
  if (!collections.length) return;
  const indexes = await db.collection('starmarks').indexes();
  const ttl = indexes.find(
    (index) => index.key.createdAt === 1 && index.expireAfterSeconds != null,
  );
  if (ttl)
    await db.command({
      collMod: 'starmarks',
      index: { name: ttl.name, expireAfterSeconds: 47 * 86400 },
    });
}
