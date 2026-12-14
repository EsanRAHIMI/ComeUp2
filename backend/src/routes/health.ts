import type { FastifyPluginAsync } from 'fastify';
import mongoose from 'mongoose';
import { APP_VERSION } from '../config/version.js';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => {
    const mongoConnected = mongoose.connection.readyState === 1;
    return {
      ok: mongoConnected,
      service: 'comeup-backend',
      version: APP_VERSION,
      mongo: mongoConnected ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    };
  });
};
