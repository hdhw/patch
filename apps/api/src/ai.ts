import { CreateModel, CreateProvider, PutRoute, ROUTE_PURPOSES, UpdateModel, UpdateProvider } from '@patch/core';
import { DEFAULT_BASE_URL, NoModelError, providerContext } from '@patch/ai';
import { aiModels, aiProviders, and, eq, inArray, isNull, modelRoutes } from '@patch/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { describe, ApiError, type Http, idParam, notFound, type User } from './http.ts';

type Scope = { orgId: string | null; user: User };
const hint = (key: string) => key.slice(-4);

/** The same routes twice: an organization's own providers, and the platform's. */
export function aiRoutes(app: FastifyInstance, h: Http, prefix: string, scopeOf: (req: FastifyRequest) => Promise<Scope>) {
  const { s } = h;
  const inScope = (orgId: string | null) => (orgId ? eq(aiProviders.orgId, orgId) : isNull(aiProviders.orgId));
  const providerOf = async (req: FastifyRequest) => {
    const scope = await scopeOf(req);
    const [provider] = await s.db.select().from(aiProviders).where(and(eq(aiProviders.id, idParam(req)), inScope(scope.orgId)));
    if (!provider) throw notFound();
    return { ...scope, provider };
  };
  const modelOf = async (req: FastifyRequest) => {
    const scope = await scopeOf(req);
    const [row] = await s.db.select({ model: aiModels, provider: aiProviders }).from(aiModels).innerJoin(aiProviders, eq(aiModels.providerId, aiProviders.id)).where(and(eq(aiModels.id, idParam(req)), inScope(scope.orgId)));
    if (!row) throw notFound();
    return { ...scope, ...row };
  };
  const checkUrl = (orgId: string | null, url: string | undefined, allowPrivate: boolean | undefined) => {
    if (orgId && allowPrivate) throw new ApiError(400, 'invalid', 'Private network addresses are only available to the platform administrator');
    if (orgId && url && !url.startsWith('https:')) throw new ApiError(400, 'invalid', 'The base URL must use https');
  };

  app.get(`${prefix}/ai`, async (req) => {
    const { orgId } = await scopeOf(req);
    const [providers, models, routes, effective] = await Promise.all([
      s.db.select().from(aiProviders).where(inScope(orgId)).orderBy(aiProviders.createdAt),
      s.db.select({ m: aiModels }).from(aiModels).innerJoin(aiProviders, eq(aiModels.providerId, aiProviders.id)).where(inScope(orgId)).orderBy(aiModels.model),
      s.db.select().from(modelRoutes).where(orgId ? eq(modelRoutes.orgId, orgId) : isNull(modelRoutes.orgId)),
      // What a review started now would use, including the platform's models when the organization has none.
      orgId ? Promise.all(ROUTE_PURPOSES.map((purpose) => s.ai.route(orgId, purpose).then(
        (r) => ({ purpose, source: r.targets[0]!.provider.orgId ? 'organization' : 'platform', models: r.targets.map((t) => t.model.model), contextBudget: r.contextBudget }),
        (e: unknown) => {
          if (e instanceof NoModelError) return { purpose, source: 'none', models: [], contextBudget: null };
          throw e;
        }))) : null,
    ]);
    return {
      providers: providers.map(({ apiKey, ...p }) => ({ ...p, hasKey: apiKey !== null, models: models.filter((x) => x.m.providerId === p.id).map((x) => x.m) })),
      routes: routes.map((r) => ({ purpose: r.purpose, modelIds: r.modelIds, contextBudget: r.contextBudget })), effective,
    };
  });

  app.post(`${prefix}/providers`, async (req) => {
    const { orgId, user } = await scopeOf(req);
    const b = CreateProvider.parse(req.body);
    checkUrl(orgId, b.baseUrl, b.allowPrivateNetwork);
    const baseUrl = b.baseUrl ?? (b.kind === 'custom' ? null : DEFAULT_BASE_URL[b.kind]);
    if (!baseUrl) throw new ApiError(400, 'invalid', 'This provider needs a base URL');
    // The ID is chosen first because the key is encrypted for this exact row.
    const id = crypto.randomUUID();
    await s.db.insert(aiProviders).values({
      id, orgId, kind: b.kind, name: b.name, baseUrl: baseUrl.replace(/\/+$/, ''), allowPrivateNetwork: b.allowPrivateNetwork ?? false, ...(b.maxConcurrency ? { maxConcurrency: b.maxConcurrency } : {}),
      ...(b.apiKey ? { apiKey: s.box.seal(b.apiKey, providerContext(id)), keyHint: hint(b.apiKey) } : {}),
    });
    await h.audit(req, user, { orgId, action: 'provider.created', target: b.name, detail: { kind: b.kind, baseUrl } });
    return { id };
  });
  app.patch(`${prefix}/providers/:id`, async (req) => {
    const { orgId, user, provider } = await providerOf(req);
    const { apiKey, ...b } = UpdateProvider.parse(req.body);
    checkUrl(orgId, b.baseUrl, b.allowPrivateNetwork);
    // Otherwise pointing the URL at another server would hand it the stored key.
    if (b.baseUrl && b.baseUrl !== provider.baseUrl && provider.apiKey && !apiKey) throw new ApiError(400, 'key_required', 'Enter the API key again when you change the base URL');
    await s.db.update(aiProviders).set({ ...b, ...(apiKey ? { apiKey: s.box.seal(apiKey, providerContext(provider.id)), keyHint: hint(apiKey) } : {}), id: provider.id }).where(eq(aiProviders.id, provider.id));
    await h.audit(req, user, { orgId, action: 'provider.updated', target: provider.name, detail: { ...b, ...(apiKey ? { apiKey: '(replaced)' } : {}) } });
    return { ok: true };
  });
  app.delete(`${prefix}/providers/:id`, async (req) => {
    const { orgId, user, provider } = await providerOf(req);
    await s.db.delete(aiProviders).where(eq(aiProviders.id, provider.id));
    await h.audit(req, user, { orgId, action: 'provider.deleted', target: provider.name });
    return { ok: true };
  });
  /** Lists the provider's models with the stored key, which also proves that the connection works. */
  app.post(`${prefix}/providers/:id/test`, async (req) => {
    const { provider } = await providerOf(req);
    await h.limit(`provider-test:${provider.id}`, 10, 60);
    const started = performance.now();
    try {
      const models = await s.ai.adapter(provider).models();
      return { ok: true, latencyMs: Math.round(performance.now() - started), models: models.slice(0, 500), error: null };
    } catch (e) {
      return { ok: false, latencyMs: null, models: [], error: describe(e).message };
    }
  });

  app.post(`${prefix}/providers/:id/models`, async (req) => {
    const { orgId, user, provider } = await providerOf(req);
    const b = CreateModel.parse(req.body);
    const [m] = await s.db.insert(aiModels).values({ providerId: provider.id, ...b }).onConflictDoNothing().returning();
    if (!m) throw new ApiError(409, 'exists', 'This model was already added');
    await h.audit(req, user, { orgId, action: 'model.created', target: `${provider.name} ${b.model}` });
    return m;
  });
  app.patch(`${prefix}/models/:id`, async (req) => {
    const { orgId, user, model, provider } = await modelOf(req);
    const b = UpdateModel.parse(req.body);
    await s.db.update(aiModels).set({ ...b, id: model.id }).where(eq(aiModels.id, model.id));
    await h.audit(req, user, { orgId, action: 'model.updated', target: `${provider.name} ${model.model}`, detail: b });
    return { ok: true };
  });
  app.delete(`${prefix}/models/:id`, async (req) => {
    const { orgId, user, model, provider } = await modelOf(req);
    await s.db.delete(aiModels).where(eq(aiModels.id, model.id));
    await h.audit(req, user, { orgId, action: 'model.deleted', target: `${provider.name} ${model.model}` });
    return { ok: true };
  });

  app.put(`${prefix}/routes`, async (req) => {
    const { orgId, user } = await scopeOf(req);
    const b = PutRoute.parse(req.body);
    const found = b.modelIds.length ? await s.db.select({ id: aiModels.id, kind: aiModels.kind }).from(aiModels).innerJoin(aiProviders, eq(aiModels.providerId, aiProviders.id)).where(and(inArray(aiModels.id, b.modelIds), inScope(orgId))) : [];
    const kind = b.purpose === 'embedding' ? 'embedding' : 'chat';
    if (found.length !== new Set(b.modelIds).size || found.some((m) => m.kind !== kind)) throw new ApiError(400, 'invalid', `Choose ${kind} models from the list`);
    await s.db.insert(modelRoutes).values({ orgId, ...b }).onConflictDoUpdate({ target: [modelRoutes.orgId, modelRoutes.purpose], set: { modelIds: b.modelIds, contextBudget: b.contextBudget } });
    await h.audit(req, user, { orgId, action: 'route.updated', target: b.purpose, detail: { models: b.modelIds.length, contextBudget: b.contextBudget } });
    return { ok: true };
  });
}
