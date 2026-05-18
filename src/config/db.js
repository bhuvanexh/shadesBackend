import mongoose from 'mongoose';
import { mongoUri } from './env.js';

const connectDB = async () => {
  try {
    await mongoose.connect(mongoUri);
    console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
  } catch (err) {
    console.error('MongoDB connection failed:', err.message);
    throw err;
  }
};

export default connectDB;
