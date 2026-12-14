import type { FastifyPluginAsync } from 'fastify';
import { APP_VERSION } from '../config/version.js';
import { isPlateImageGenConfigured } from '../services/nutritionPlateImage.js';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => ({
    ok: true,
    service: 'comeup-ai',
    version: APP_VERSION,
    gpt: Boolean(process.env.GPT_API_KEY?.trim()),
    plateImageGen: isPlateImageGenConfigured(),
    timestamp: new Date().toISOString(),
  }));
};
