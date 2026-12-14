import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { Program } from '../models/Program.js';
import { coachPlanImportSchema, parseCoachPlan } from '../services/coachPlanParser.js';
import { createShareCode } from '../services/shareCodes.js';
import { objectIdSchema, onlyProvidedKeys, parseBody, programInputSchema } from '../utils/schemas.js';

export const programRoutes: FastifyPluginAsync = async (app) => {
  app.get('/programs', { preHandler: [app.authenticate] }, async (request) => {
    return {
      programs: await Program.find({ ownerId: request.user.sub }).sort({ updatedAt: -1 }),
    };
  });

  app.post('/programs', { preHandler: [app.authenticate] }, async (request, reply) => {
    const input = parseBody(programInputSchema, request.body);
    const program = await Program.create({ ...input, ownerId: request.user.sub });
    return reply.code(201).send({ program });
  });

  // Preview a coach-plan import WITHOUT saving — returns the parsed program plus a
  // per-exercise review list so the user can correct low-confidence items first.
  app.post('/programs/import-coach-plan/preview', { preHandler: [app.authenticate] }, async (request) => {
    const rawInput = parseBody(coachPlanImportSchema, request.body);
    const input = { ...rawInput, weeks: rawInput.weeks ?? 12, sessionDuration: rawInput.sessionDuration ?? 75 };
    const parsed = parseCoachPlan(input);
    return { program: parsed.program, review: parsed.review, flaggedCount: parsed.flaggedCount };
  });

  app.post('/programs/import-coach-plan', { preHandler: [app.authenticate] }, async (request, reply) => {
    const rawInput = parseBody(coachPlanImportSchema, request.body);
    const input = {
      ...rawInput,
      weeks: rawInput.weeks ?? 12,
      sessionDuration: rawInput.sessionDuration ?? 75,
    };
    const parsed = parseCoachPlan(input);
    const program = await Program.create({ ...parsed.program, ownerId: request.user.sub });
    return reply.code(201).send({ program, review: parsed.review, flaggedCount: parsed.flaggedCount });
  });

  // Duplicate an existing program as an inactive copy.
  app.post('/programs/:id/duplicate', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = parseBody(z.object({ id: objectIdSchema }), request.params);
    const source = await Program.findOne({ _id: params.id, ownerId: request.user.sub });
    if (!source) return reply.code(404).send({ message: 'Program not found' });

    const copy = source.toObject() as Record<string, unknown>;
    delete copy._id;
    delete copy.shareCode;
    delete copy.createdAt;
    delete copy.updatedAt;

    const program = await Program.create({
      ...copy,
      name: `${source.name} (copy)`,
      isActive: false,
      isPublic: false,
      ownerId: request.user.sub,
    });
    return reply.code(201).send({ program });
  });

  app.get('/programs/active', { preHandler: [app.authenticate] }, async (request, reply) => {
    const program = await Program.findOne({ ownerId: request.user.sub, isActive: true });
    if (!program) return reply.code(404).send({ message: 'No active program' });
    return { program };
  });

  app.patch('/programs/:id', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = parseBody(z.object({ id: objectIdSchema }), request.params);
    // Zod 4 fills `.default()`s even inside `.partial()`, which would reset fields the
    // client did not send (e.g. wipe `schedule`). Keep only the keys actually provided.
    const input = onlyProvidedKeys(parseBody(programInputSchema.partial(), request.body), request.body);
    const program = await Program.findOneAndUpdate(
      { _id: params.id, ownerId: request.user.sub },
      input,
      { new: true },
    );
    if (!program) return reply.code(404).send({ message: 'Program not found' });
    return { program };
  });

  app.post('/programs/:id/activate', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = parseBody(z.object({ id: objectIdSchema }), request.params);
    const program = await Program.findOne({ _id: params.id, ownerId: request.user.sub });
    if (!program) return reply.code(404).send({ message: 'Program not found' });

    // Clear the others first and never touch this one, so overlapping activations
    // (user or admin) cannot leave the owner with zero active programs.
    await Program.updateMany({ ownerId: request.user.sub, _id: { $ne: program._id } }, { isActive: false });
    const activated = await Program.findByIdAndUpdate(program._id, { isActive: true }, { new: true });
    return { program: activated };
  });

  app.delete('/programs/:id', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = parseBody(z.object({ id: objectIdSchema }), request.params);
    const result = await Program.deleteOne({ _id: params.id, ownerId: request.user.sub });
    if (!result.deletedCount) return reply.code(404).send({ message: 'Program not found' });
    return reply.code(204).send();
  });

  app.post('/programs/:id/share', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = parseBody(z.object({ id: objectIdSchema }), request.params);
    const program = await Program.findOne({ _id: params.id, ownerId: request.user.sub });
    if (!program) return reply.code(404).send({ message: 'Program not found' });

    program.isPublic = true;
    program.shareCode = program.shareCode || createShareCode();
    await program.save();
    return { shareCode: program.shareCode, program };
  });

  app.post('/programs/import/:shareCode', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = parseBody(z.object({ shareCode: z.string().min(3) }), request.params);
    const publicProgram = await Program.findOne({ shareCode: params.shareCode.toUpperCase(), isPublic: true });
    if (!publicProgram) return reply.code(404).send({ message: 'Shared program not found' });

    const program = await Program.create({
      ownerId: request.user.sub,
      name: publicProgram.name,
      description: publicProgram.description,
      difficulty: publicProgram.difficulty,
      duration: publicProgram.duration,
      exercises: publicProgram.exercises,
      daysPerWeek: publicProgram.daysPerWeek,
      tags: publicProgram.tags,
      totalCalories: publicProgram.totalCalories,
      // Keep the day structure and coaching notes; dropping them turned an
      // imported multi-day program into a flat exercise list.
      schedule: publicProgram.schedule,
      executionRules: publicProgram.executionRules,
      nutrition: publicProgram.nutrition,
      supplements: publicProgram.supplements,
      longTermGoal: publicProgram.longTermGoal,
      isActive: false,
      isPublic: false,
    });
    return reply.code(201).send({ program });
  });
};
