// Offline checks: runs the built nodes against a fake HTTP layer. No network, no API key.
// Run `npm run build` first, then `node scripts/offline-checks.cjs`.
const { createHmac } = require('crypto');
const { ApiForSocialMedia } = require('../dist/nodes/ApiForSocialMedia/ApiForSocialMedia.node.js');
const {
	ApiForSocialMediaTrigger,
} = require('../dist/nodes/ApiForSocialMediaTrigger/ApiForSocialMediaTrigger.node.js');

const BASE = 'https://api.apiforsocialmedia.com/v1';
let passed = 0;
let failed = 0;

function check(name, condition, detail) {
	if (condition) {
		passed += 1;
	} else {
		failed += 1;
		console.log(`FAIL  ${name}${detail ? `  -> ${detail}` : ''}`);
	}
}

function pick(object, path) {
	return path.split('.').reduce((value, key) => (value == null ? undefined : value[key]), object);
}

// A stand-in for n8n's execute context. `responses` are handed out in order.
function fakeExecute(params, responses, { items = [{ json: {} }], continueOnFail = false } = {}) {
	const calls = [];
	const queue = [...responses];
	return {
		calls,
		getInputData: () => items,
		getNodeParameter: (name, _i, fallback) => {
			const value = pick(params, name);
			return value === undefined ? fallback : value;
		},
		getNode: () => ({ id: 'node-1', name: 'API for Social Media', type: 'test', typeVersion: 1 }),
		getExecutionId: () => 'exec-9',
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (credential, options) => {
				calls.push({ credential, ...options });
				const next = queue.shift() ?? { statusCode: 200, body: { data: {} } };
				return typeof next === 'function' ? next(options) : next;
			},
		},
	};
}

async function run(params, responses, options) {
	const context = fakeExecute(params, responses, options);
	const node = new ApiForSocialMedia();
	try {
		const output = await node.execute.call(context);
		return { calls: context.calls, items: output[0].map((item) => item.json) };
	} catch (error) {
		return { calls: context.calls, error };
	}
}

const ok = (body, statusCode = 200) => ({ statusCode, body });

async function main() {
	const node = new ApiForSocialMedia();
	const trigger = new ApiForSocialMediaTrigger();

	// ── Descriptions ───────────────────────────────────────────────
	check('node name', node.description.name === 'apiForSocialMedia');
	check('node display name', node.description.displayName === 'API for Social Media');
	check('trigger name', trigger.description.name === 'apiForSocialMediaTrigger');
	check(
		'trigger display name',
		trigger.description.displayName === 'API for Social Media Trigger',
	);
	check('node credential', node.description.credentials[0].name === 'apiForSocialMediaApi');
	check('trigger credential', trigger.description.credentials[0].name === 'apiForSocialMediaApi');
	const resources = node.description.properties.find((p) => p.name === 'resource').options;
	check(
		'three resources',
		resources.map((o) => o.value).join() === 'post,channel,socialData',
		resources.map((o) => o.value).join(),
	);
	check(
		'no brand leftovers in descriptions',
		!/juic/i.test(JSON.stringify(node.description) + JSON.stringify(trigger.description)),
	);
	const events = trigger.description.properties.find((p) => p.name === 'events').options;
	check(
		'trigger events match the spec',
		events
			.map((o) => o.value)
			.sort()
			.join() ===
			'publishing.channel.expired,publishing.post.failed,publishing.post.published',
	);
	const networks = node.description.properties.find((p) => p.name === 'network').options;
	check('13 networks to connect', networks.length === 13, String(networks.length));

	// ── Post > Create ──────────────────────────────────────────────
	let r = await run(
		{
			resource: 'post',
			operation: 'create',
			channelIds: ['ch_1', 'ch_2'],
			text: 'Hello',
			additionalFields: {},
			options: {},
		},
		[ok({ data: { id: 'p1', status: 'publishing' } }, 201)],
	);
	check('create: POST /publishing/posts', r.calls[0].method === 'POST' && r.calls[0].url === `${BASE}/publishing/posts`, r.calls[0].url);
	check('create: uses the package credential', r.calls[0].credential === 'apiForSocialMediaApi');
	check('create: channels as objects', JSON.stringify(r.calls[0].body.channels) === '[{"id":"ch_1"},{"id":"ch_2"}]');
	check('create: text sent', r.calls[0].body.text === 'Hello');
	check('create: no status when publishing now', r.calls[0].body.status === undefined);
	check('create: default idempotency key', r.calls[0].headers['Idempotency-Key'] === 'n8n-exec-9-node-1-0');
	check('create: returns the post', r.items[0].id === 'p1');
	check('create: no client header left over', !Object.keys(r.calls[0].headers).some((h) => /juic/i.test(h)));

	r = await run(
		{
			resource: 'post',
			operation: 'create',
			channelIds: 'ch_1, ch_2',
			text: '',
			additionalFields: {
				mediaUi: { media: [{ url: 'https://x.test/a', kind: 'image' }, { url: 'https://x.test/b.mp4', kind: 'auto' }] },
				mediaUrls: 'https://x.test/c.jpg',
				firstComment: 'First',
				scheduledAt: '2027-06-01T09:00:00+02:00',
				saveAsDraft: true,
				channelSettingsUi: {
					settings: [
						{ channelId: 'ch_2', format: 'Reel' },
						{ channelId: 'ch_3', networkOptions: '{"subreddit":"webdev"}' },
					],
				},
			},
			options: { idempotencyKey: 'my-key' },
		},
		[ok({ data: { id: 'p2' }, meta: { replayed: true } })],
	);
	const body = r.calls[0].body;
	check('create: comma list of channels', body.channels.length === 3);
	check('create: format per channel', body.channels[1].format === 'Reel');
	check('create: network options parsed', body.channels[2].network_options.subreddit === 'webdev');
	check('create: media with and without kind', JSON.stringify(body.media) === '[{"url":"https://x.test/a","kind":"image"},{"url":"https://x.test/b.mp4"},{"url":"https://x.test/c.jpg"}]', JSON.stringify(body.media));
	check('create: first comment', body.first_comment === 'First');
	check('create: scheduled_at in ISO', body.scheduled_at === '2027-06-01T07:00:00.000Z', body.scheduled_at);
	check('create: draft status', body.status === 'draft');
	check('create: own idempotency key', r.calls[0].headers['Idempotency-Key'] === 'my-key');
	check('create: replay flagged', r.items[0].replayed === true);

	r = await run({ resource: 'post', operation: 'create', channelIds: [], text: 'x', additionalFields: {}, options: {} }, []);
	check('create: needs a channel', !!r.error && /at least one channel/.test(r.error.message) && r.calls.length === 0);
	r = await run({ resource: 'post', operation: 'create', channelIds: ['c'], text: '', additionalFields: {}, options: {} }, []);
	check('create: needs text or media', !!r.error && /text, media or both/.test(r.error.message));
	r = await run(
		{ resource: 'post', operation: 'create', channelIds: ['c'], text: 'x', additionalFields: { channelSettingsUi: { settings: [{ channelId: 'c', networkOptions: 'not json' }] } }, options: {} },
		[],
	);
	check('create: bad network options refused', !!r.error && /JSON object/.test(r.error.message));

	// ── Post > other operations ────────────────────────────────────
	r = await run({ resource: 'post', operation: 'get', postId: ' p 1 ' }, [ok({ data: { id: 'p1' } })]);
	check('get: GET with trimmed, encoded id', r.calls[0].method === 'GET' && r.calls[0].url === `${BASE}/publishing/posts/p%201`, r.calls[0].url);

	r = await run(
		{ resource: 'post', operation: 'getAll', returnAll: true, filters: { status: 'scheduled' } },
		[ok({ data: [{ id: 1 }, { id: 2 }], meta: { total_pages: 2 } }), ok({ data: [{ id: 3 }], meta: { total_pages: 2 } })],
	);
	check('get many: follows pages', r.calls.length === 2 && r.items.length === 3);
	check('get many: status filter and page size', r.calls[1].qs.status === 'scheduled' && r.calls[1].qs.page === 2 && r.calls[1].qs.per_page === 100);
	r = await run(
		{ resource: 'post', operation: 'getAll', returnAll: false, limit: 1, filters: {} },
		[ok({ data: [{ id: 1 }, { id: 2 }], meta: { total_pages: 5 } })],
	);
	check('get many: limit stops paging', r.calls.length === 1 && r.items.length === 1 && r.calls[0].qs.status === undefined);

	r = await run(
		{ resource: 'post', operation: 'update', postId: 'p1', updateFields: { text: 'New', status: 'draft', channelIds: ['ch_9'] } },
		[ok({ data: { id: 'p1' } })],
	);
	check('edit: PATCH with only the set fields', r.calls[0].method === 'PATCH' && JSON.stringify(r.calls[0].body) === '{"text":"New","status":"draft","channels":[{"id":"ch_9"}]}', JSON.stringify(r.calls[0].body));
	r = await run({ resource: 'post', operation: 'update', postId: 'p1', updateFields: {} }, []);
	check('edit: empty change refused', !!r.error && /at least one field/.test(r.error.message));

	r = await run({ resource: 'post', operation: 'publishNow', postId: 'p1' }, [ok({ data: { id: 'p1' } }, 202)]);
	check('publish now: POST …/publish', r.calls[0].method === 'POST' && r.calls[0].url.endsWith('/publishing/posts/p1/publish'));
	r = await run({ resource: 'post', operation: 'retry', postId: 'p1' }, [ok({ data: { id: 'p1' } }, 202)]);
	check('retry: POST …/retry', r.calls[0].method === 'POST' && r.calls[0].url.endsWith('/publishing/posts/p1/retry'));
	r = await run({ resource: 'post', operation: 'getAnalytics', postId: 'p1' }, [ok({ data: { likes: 3 } })]);
	check('analytics: GET …/analytics', r.calls[0].method === 'GET' && r.calls[0].url.endsWith('/publishing/posts/p1/analytics') && r.items[0].likes === 3);
	r = await run({ resource: 'post', operation: 'delete', postId: 'p1' }, [ok(undefined, 204)]);
	check('delete: DELETE and a confirmation item', r.calls[0].method === 'DELETE' && r.items[0].deleted === true && r.items[0].id === 'p1');

	// ── Errors ─────────────────────────────────────────────────────
	r = await run({ resource: 'post', operation: 'get', postId: 'p1' }, [
		ok({ error: { code: 'plan_required', message: 'Choose a plan to use the API', action: { checkout_url: 'https://app.test/plans' } } }, 403),
	]);
	check('error: API message kept', !!r.error && r.error.message === 'Choose a plan to use the API', r.error && r.error.message);
	check('error: hint, link and code in the description', !!r.error && /not chosen a plan/.test(r.error.description) && /https:\/\/app\.test\/plans/.test(r.error.description) && /plan_required/.test(r.error.description), r.error && r.error.description);
	r = await run({ resource: 'post', operation: 'get', postId: 'p1' }, [ok({}, 500)]);
	check('error: fallback message names the product', !!r.error && r.error.message === 'API for Social Media returned HTTP 500', r.error && r.error.message);
	r = await run({ resource: 'post', operation: 'get', postId: 'p1' }, [ok({ error: { code: 'not_found', message: 'No such post' } }, 404)], { continueOnFail: true });
	check('error: continue on fail returns an item', !r.error && r.items[0].error === 'No such post');

	const realSetTimeout = global.setTimeout;
	global.setTimeout = (fn) => realSetTimeout(fn, 0);
	r = await run({ resource: 'post', operation: 'delete', postId: 'p1' }, [
		ok({ error: { code: 'post_in_handoff', message: 'wait' } }, 409),
		ok({ error: { code: 'post_in_handoff', message: 'wait' } }, 409),
		ok(undefined, 204),
	]);
	global.setTimeout = realSetTimeout;
	check('handoff: waits and resends', !r.error && r.calls.length === 3 && r.items[0].deleted === true, `calls ${r.calls.length}`);

	// ── Channel ────────────────────────────────────────────────────
	r = await run({ resource: 'channel', operation: 'getAll' }, [ok({ data: [{ id: 'c1' }, { id: 'c2' }] })]);
	check('channels: GET list, one item each', r.calls[0].url === `${BASE}/publishing/channels` && r.items.length === 2);
	r = await run({ resource: 'channel', operation: 'getConnectLink', network: 'linkedin', redirectUrl: '' }, [ok({ data: { url: 'https://c.test' } }, 201)]);
	check('connect link: network only', r.calls[0].url.endsWith('/publishing/channels/connect_url') && JSON.stringify(r.calls[0].body) === '{"network":"linkedin"}');
	r = await run({ resource: 'channel', operation: 'getConnectLink', network: 'gmb', redirectUrl: 'https://me.test/done' }, [ok({ data: {} }, 201)]);
	check('connect link: redirect url', r.calls[0].body.redirect_url === 'https://me.test/done');
	r = await run({ resource: 'channel', operation: 'getReconnectLink', channelId: 'c1', redirectUrl: '' }, [ok({ data: {} }, 201)]);
	check('reconnect link: POST …/reconnect_url', r.calls[0].method === 'POST' && r.calls[0].url.endsWith('/publishing/channels/c1/reconnect_url'));
	r = await run({ resource: 'channel', operation: 'disconnect', channelId: 'c1', disconnectOptions: { force: true } }, [ok(undefined, 204)]);
	check('disconnect: DELETE with force', r.calls[0].method === 'DELETE' && r.calls[0].qs.force === true && r.items[0].disconnected === true);
	r = await run({ resource: 'channel', operation: 'disconnect', channelId: 'c1', disconnectOptions: {} }, [ok(undefined, 204)]);
	check('disconnect: no force by default', r.calls[0].qs === undefined);

	const loadContext = fakeExecute({}, [ok({ data: [{ id: 'c1', network_name: 'LinkedIn', display_name: 'Acme', account_type: 'page', status: 'needs_reconnecting' }] })]);
	const options = await node.methods.loadOptions.getChannels.call(loadContext);
	check('channel picker label', options[0].value === 'c1' && options[0].name === 'LinkedIn: Acme, page (needs reconnecting)', options[0].name);

	// ── Social Data ────────────────────────────────────────────────
	r = await run(
		{ resource: 'socialData', operation: 'searchPosts', term: '@nasa', platforms: ['YouTube', 'X'], termType: 'auto', returnAll: false, limit: 1 },
		[ok({ data: [{ platform: 'YouTube', id: 1 }, { platform: 'YouTube', id: 2 }, { platform: 'X', id: 3 }], meta: { platforms: [{ platform: 'YouTube', success: true }, { platform: 'X', success: true }] } })],
	);
	check('search posts: GET /data/posts', r.calls[0].method === 'GET' && r.calls[0].url === `${BASE}/data/posts`);
	check('search posts: query', r.calls[0].qs.term === '@nasa' && r.calls[0].qs.platforms === 'YouTube,X' && r.calls[0].qs.term_type === undefined);
	check('search posts: limit per platform', r.items.length === 2 && r.items[0].id === 1 && r.items[1].id === 3);

	r = await run(
		{ resource: 'socialData', operation: 'searchPosts', term: 'webdev', platforms: ['Reddit', 'X'], termType: 'channel', returnAll: false, limit: 50 },
		[
			ok({ data: [{ platform: 'X', id: 1 }], meta: { platforms: [{ platform: 'Reddit', success: false, error_code: 'fetch_timeout' }, { platform: 'X', success: true }] } }),
			ok({ data: [{ platform: 'Reddit', id: 2 }], meta: { platforms: [{ platform: 'Reddit', success: true }] } }),
		],
	);
	check('search posts: term type sent', r.calls[0].qs.term_type === 'channel');
	check('search posts: transient failure retried alone', r.calls.length === 2 && r.calls[1].qs.platforms === 'Reddit' && r.items.length === 2);

	r = await run(
		{ resource: 'socialData', operation: 'searchPosts', term: 'x', platforms: ['Reddit', 'X'], termType: 'auto', returnAll: false, limit: 50 },
		[ok({ data: [{ platform: 'X', id: 1 }], meta: { platforms: [{ platform: 'Reddit', success: false, error_code: 'invalid_term_type', message: 'Reddit needs a term type' }, { platform: 'X', success: true }] } })],
	);
	check('search posts: a failed platform becomes an error item', r.items.length === 2 && r.items[1].error === true && r.items[1].error_code === 'invalid_term_type');

	r = await run(
		{ resource: 'socialData', operation: 'searchPosts', term: 'x', platforms: ['Reddit'], termType: 'auto', returnAll: false, limit: 50 },
		[ok({ data: [], meta: { platforms: [{ platform: 'Reddit', success: false, error_code: 'invalid_term_type', message: 'Reddit needs a term type' }] } })],
	);
	check('search posts: fails when every platform failed', !!r.error && r.error.message === 'No platform returned results' && /Reddit needs a term type/.test(r.error.description));

	r = await run(
		{ resource: 'socialData', operation: 'searchPosts', term: 'nasa', platforms: ['YouTube', 'X'], termType: 'auto', returnAll: true },
		[
			ok({ data: [{ platform: 'YouTube', id: 1 }, { platform: 'X', id: 2 }], meta: { platforms: [{ platform: 'YouTube', success: true, next_cursor: 'cur_y' }, { platform: 'X', success: true, next_cursor: null }] } }),
			ok({ data: [{ platform: 'YouTube', id: 3 }], meta: { platforms: [{ platform: 'YouTube', success: true, next_cursor: null }] } }),
		],
	);
	check('search posts: return all follows cursors', r.calls.length === 2 && r.calls[1].qs.platforms === 'YouTube' && r.calls[1].qs.cursor === 'cur_y' && r.calls[1].qs.term === 'nasa' && r.items.length === 3);

	r = await run(
		{ resource: 'socialData', operation: 'searchPosts', term: 'nasa', platforms: ['X'], termType: 'auto', returnAll: false, limit: 50, dataOptions: { output: 'raw' } },
		[ok({ data: [{ platform: 'X', id: 1 }], meta: { platforms: [{ platform: 'X', success: true }] } })],
	);
	check('search posts: raw output', r.items.length === 1 && Array.isArray(r.items[0].data) && !!r.items[0].meta);

	r = await run(
		{ resource: 'socialData', operation: 'lookUpProfiles', handles: 'nasa,spacex', profilePlatforms: ['Instagram', 'Twitter'] },
		[ok({ data: [{ platform: 'Instagram', term: 'nasa', profiles: [] }], meta: { platforms: [{ platform: 'Instagram', success: true }, { platform: 'Twitter', success: true }] } })],
	);
	check('profiles: GET /data/profiles with term and platforms', r.calls[0].url === `${BASE}/data/profiles` && r.calls[0].qs.term === 'nasa,spacex' && r.calls[0].qs.platforms === 'Instagram,Twitter' && r.items.length === 1);

	r = await run({ resource: 'post', operation: 'nope' }, []);
	check('unknown operation refused', !!r.error && /Unknown operation/.test(r.error.message));

	// ── Trigger ────────────────────────────────────────────────────
	function fakeHook(staticData, params, responses, webhookUrl = 'https://n8n.test/webhook/abc') {
		const context = fakeExecute(params, responses);
		context.getWorkflowStaticData = () => staticData;
		context.getNodeWebhookUrl = () => webhookUrl;
		context.helpers.httpRequestWithAuthentication = async (credential, options) => {
			context.calls.push({ credential, ...options });
			const next = responses.shift();
			if (next instanceof Error) throw next;
			return next;
		};
		return context;
	}
	const hooks = trigger.webhookMethods.default;

	let state = {};
	let hook = fakeHook(state, { events: ['publishing.post.published'] }, [
		{ data: [{ id: 5, url: 'https://n8n.test/webhook/abc', status: 'active' }], meta: { total_pages: 1 } },
		{},
		{ data: { id: 7, secret: 'whsec' } },
	]);
	await hooks.create.call(hook);
	check('trigger create: removes an orphan at the same URL', hook.calls[1].method === 'DELETE' && hook.calls[1].url === `${BASE}/webhooks/5`);
	check('trigger create: subscribes the chosen events', hook.calls[2].method === 'POST' && hook.calls[2].url === `${BASE}/webhooks` && JSON.stringify(hook.calls[2].body) === '{"url":"https://n8n.test/webhook/abc","subscribed_events":["publishing.post.published"]}');
	check('trigger create: keeps id and secret', state.webhookId === 7 && state.webhookSecret === 'whsec');

	hook = fakeHook({}, { events: [] }, [], 'http://localhost:5678/webhook/abc');
	let httpError;
	try {
		await hooks.create.call(hook);
	} catch (error) {
		httpError = error;
	}
	check('trigger create: refuses a non-HTTPS address', !!httpError && /HTTPS/.test(httpError.message) && hook.calls.length === 0);

	hook = fakeHook(state, {}, [{ data: [{ id: 7, url: 'https://n8n.test/webhook/abc', status: 'active' }], meta: { total_pages: 1 } }]);
	check('trigger exists: active webhook is reused', (await hooks.checkExists.call(hook)) === true);
	hook = fakeHook(state, {}, [{ data: [{ id: 7, url: 'https://n8n.test/webhook/abc', status: 'disabled' }], meta: { total_pages: 1 } }, {}]);
	check('trigger exists: disabled webhook is replaced', (await hooks.checkExists.call(hook)) === false && hook.calls[1].method === 'DELETE' && state.webhookId === undefined);

	state = { webhookId: 7, webhookSecret: 'whsec' };
	hook = fakeHook(state, {}, [{}]);
	await hooks.delete.call(hook);
	check('trigger delete: removes the webhook and the secret', hook.calls[0].url === `${BASE}/webhooks/7` && state.webhookSecret === undefined);

	function fakeWebhook(payload, { secret = 'whsec', header = 'x-signature', sign = secret, events = ['publishing.post.published'] } = {}) {
		const raw = Buffer.from(JSON.stringify(payload));
		const signature = `sha256=${createHmac('sha256', sign).update(raw).digest('hex')}`;
		const response = { code: undefined, status(code) { this.code = code; return this; }, send() {} };
		return {
			response,
			getRequestObject: () => ({ rawBody: raw, readRawBody: async () => {} }),
			getWorkflowStaticData: () => ({ webhookId: 7, webhookSecret: secret }),
			getHeaderData: () => ({ [header]: signature }),
			getResponseObject: () => response,
			getBodyData: () => payload,
			getNodeParameter: () => events,
		};
	}
	const delivery = { id: 11, event: 'publishing.post.published', occurred_at: '2027-01-01T00:00:00Z', data: { post: { id: 'p1', status: 'published' } } };
	let w = fakeWebhook(delivery);
	let result = await trigger.webhook.call(w);
	check('trigger: signed delivery becomes one item', result.workflowData[0][0].json.id === 'p1' && result.workflowData[0][0].json.event === 'publishing.post.published' && result.workflowData[0][0].json.event_id === 11);
	w = fakeWebhook(delivery, { sign: 'wrong' });
	result = await trigger.webhook.call(w);
	check('trigger: wrong signature answers 401', result.noWebhookResponse === true && w.response.code === 401);
	w = fakeWebhook(delivery, { header: 'x-other-signature' });
	result = await trigger.webhook.call(w);
	check('trigger: signature is read from X-Signature only', result.noWebhookResponse === true && w.response.code === 401);
	w = fakeWebhook({ ...delivery, event: 'publishing.post.failed' });
	result = await trigger.webhook.call(w);
	check('trigger: unsubscribed event ignored', result.webhookResponse === 'ignored');
	w = fakeWebhook({ id: 12, event: 'publishing.channel.expired', occurred_at: 'now', data: { channel: { id: 'c1' } } }, { events: ['publishing.channel.expired'] });
	result = await trigger.webhook.call(w);
	check('trigger: channel event carries the channel', result.workflowData[0][0].json.id === 'c1');
	w = fakeWebhook({ id: 13, event: 'webhook.test', occurred_at: 'now', data: { test: true } });
	result = await trigger.webhook.call(w);
	check('trigger: test delivery passes through whole', result.workflowData[0][0].json.data.test === true);

	console.log(`${passed} passed, ${failed} failed`);
	process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
