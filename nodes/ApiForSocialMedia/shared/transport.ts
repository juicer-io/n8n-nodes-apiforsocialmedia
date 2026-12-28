import {
	NodeApiError,
	sleep,
	type IDataObject,
	type IExecuteFunctions,
	type IHookFunctions,
	type IHttpRequestMethods,
	type IHttpRequestOptions,
	type ILoadOptionsFunctions,
	type IN8nHttpFullResponse,
	type JsonObject,
} from 'n8n-workflow';

export const API_BASE_URL = 'https://api.apiforsocialmedia.com/v1';

type ApiErrorBody = {
	error?: {
		code?: string;
		message?: string;
		details?: Record<string, unknown> | null;
		action?: {
			type?: string;
			upgrade_url?: string;
			connection_url?: string;
			checkout_url?: string;
		} | null;
	};
};

function actionLink(body: ApiErrorBody): string | undefined {
	const action = body.error?.action;
	if (!action) return undefined;
	return action.checkout_url ?? action.upgrade_url ?? action.connection_url;
}

// Most endpoints list strings per field; publishing errors also carry objects
// (e.g. `details.channels[]` naming each refusing channel and its reasons).
function formatDetail(value: unknown): string {
	if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
		return value.join(', ');
	}
	return typeof value === 'string' ? value : JSON.stringify(value);
}

export function describeApiError(
	body: ApiErrorBody,
	statusCode: number,
): {
	message: string;
	description: string;
} {
	const code = body.error?.code ?? `http_${statusCode}`;
	const message = body.error?.message ?? `API for Social Media returned HTTP ${statusCode}`;
	const details = body.error?.details
		? Object.entries(body.error.details)
				.map(([field, problems]) => `${field}: ${formatDetail(problems)}`)
				.join('; ')
		: undefined;
	const link = actionLink(body);

	const hints: Record<string, string> = {
		unauthorized: 'Check the API key in your API for Social Media credential.',
		plan_required:
			'This account has not chosen a plan yet. Open the link to pick one, then run the node again.',
		insufficient_credits:
			'Your API credit balance is too low for this request or for a publishing channel.',
		publishing_not_available: 'Your plan has no publishing. Open the link to add it.',
		pack_limit_reached:
			'Your plan has no free channel for this network. Open the link to add channels in Billing.',
		network_slot_taken:
			'The connect link lost its place to another channel. Ask for a new link with Channel > Get Connect Link.',
		channel_frozen:
			'A channel is paused because nothing pays for it. Add channels or credits in Billing to bring it back.',
		channel_has_scheduled_posts:
			'This channel still has posts to go out. Delete or move them, or turn on Force to take them down and disconnect.',
		unknown_channel: 'A channel ID is not one of your account’s channels.',
		post_not_editable: 'Only a draft or a post still waiting for its time can be edited.',
		post_not_publishable: 'Only a post still waiting for its time can be published now.',
		post_not_deletable: 'The post is being sent right now, or was already removed.',
		channel_needs_reconnecting:
			'A channel lost its authorization. Open the reconnect link (or use Channel > Get Reconnect Link), then retry.',
		invalid_format: 'That content format does not exist on this network.',
		validation_failed: 'The network refused the post in a dry run; see the reasons per channel.',
		x_daily_cap_reached: 'X allows 50 posts in any 24 hours through the API.',
		idempotency_key_reused:
			'This Idempotency Key was already used for a different post. Leave the option empty to let the node pick one.',
		post_not_reschedulable: 'Only a post still waiting for its time can be moved.',
		post_not_retryable: 'No channel of this post can be retried.',
		invalid_media:
			'A media URL is not a public http(s) address, or its kind is not image or video.',
		invalid_scheduled_at: 'The time must be in the future.',
		supplier_busy: 'The publishing service is busy. Wait a moment and run the node again.',
		rate_limit_exceeded:
			'Too many requests for this API key. Wait a moment and run the node again.',
		post_in_handoff:
			'The post is being handed to the networks right now. Try again in a few seconds.',
		supplier_error:
			'The publishing service did not release every channel. The channels it released were sent; the ones listed keep their scheduled time.',
	};

	const description = [
		hints[code],
		details,
		link ? `Fix it here: ${link}` : undefined,
		`Error code: ${code}`,
	]
		.filter(Boolean)
		.join(' ');

	return { message, description };
}

export async function apiRequest(
	this: IHookFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body?: IDataObject,
	qs?: IDataObject,
): Promise<IDataObject> {
	const options: IHttpRequestOptions = {
		method,
		url: `${API_BASE_URL}${endpoint}`,
		headers: { Accept: 'application/json' },
		qs,
		body,
		json: true,
	};

	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'apiForSocialMediaApi',
			options,
		)) as IDataObject;
	} catch (error) {
		throw new NodeApiError(this.getNode(), error as JsonObject);
	}
}

const HANDOFF_RETRY_DELAYS_MS = [2000, 3000, 5000, 8000, 12000];

// For programmatic nodes: runs a request and turns the API's error envelope into a
// readable n8n error with the fix link.
export async function apiRequestChecked(
	this: IExecuteFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	options: { body?: IDataObject; qs?: IDataObject; headers?: IDataObject; itemIndex?: number } = {},
): Promise<IDataObject> {
	const send = async () =>
		(await this.helpers.httpRequestWithAuthentication.call(this, 'apiForSocialMediaApi', {
			method,
			url: `${API_BASE_URL}${endpoint}`,
			headers: { Accept: 'application/json', ...options.headers },
			qs: options.qs,
			body: options.body,
			json: true,
			ignoreHttpStatusErrors: true,
			returnFullResponse: true,
		})) as IN8nHttpFullResponse;

	// A post is "in handoff" for a few seconds after it is created or scheduled, while it
	// is passed to the networks; the API answers 409 post_in_handoff until that settles. A
	// workflow that schedules and then edits, deletes or publishes the same post hits it
	// every time, so wait and resend instead of failing (about 30 seconds at most).
	let response = await send();
	for (const delayMs of HANDOFF_RETRY_DELAYS_MS) {
		const code = (response.body as ApiErrorBody | undefined)?.error?.code;
		if (response.statusCode !== 409 || code !== 'post_in_handoff') break;
		await sleep(delayMs);
		response = await send();
	}

	if (response.statusCode >= 400) {
		const body = (response.body ?? {}) as ApiErrorBody;
		const { message, description } = describeApiError(body, response.statusCode);
		throw new NodeApiError(this.getNode(), body as JsonObject, {
			message,
			description,
			httpCode: String(response.statusCode),
			itemIndex: options.itemIndex,
		});
	}

	return (response.body ?? {}) as IDataObject;
}
