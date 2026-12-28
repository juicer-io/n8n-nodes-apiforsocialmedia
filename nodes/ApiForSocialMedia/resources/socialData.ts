import {
	NodeApiError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeProperties,
	type JsonObject,
} from 'n8n-workflow';
import {
	dataPostPlatformOptions,
	dataProfilePlatformOptions,
	termTypeOptions,
} from '../shared/descriptions';

type PlatformStatus = {
	platform: string;
	success: boolean;
	count?: number;
	next_cursor?: string | null;
	error_code?: string;
	message?: string;
};

type DataRequest = (endpoint: string, qs: IDataObject) => Promise<IDataObject>;

const showForSearchPosts = { resource: ['socialData'], operation: ['searchPosts'] };
const showForLookUpProfiles = { resource: ['socialData'], operation: ['lookUpProfiles'] };

// Error codes the Data API uses for upstream hiccups that usually succeed on a second try.
const TRANSIENT_ERROR_CODES = ['fetch_timeout', 'platform_error'];

// A stop for Return All, in case a platform keeps answering with a next page.
const MAX_PAGES = 50;

function platformStatuses(body: IDataObject): PlatformStatus[] {
	return ((body.meta as IDataObject | undefined)?.platforms ?? []) as PlatformStatus[];
}

function records(body: IDataObject): IDataObject[] {
	return (body.data ?? []) as IDataObject[];
}

// The Data API answers 200 even when individual platforms fail, listing each
// platform's outcome in `meta.platforms`. Fail loudly only when nothing worked,
// so a partial result still reaches the workflow.
function failWhenEveryPlatformFailed(
	this: IExecuteFunctions,
	body: IDataObject,
	itemIndex: number,
): void {
	const platforms = platformStatuses(body);
	if (platforms.length === 0 || platforms.some((status) => status.success)) return;

	const reasons = platforms
		.map((status) => `${status.platform}: ${status.message ?? status.error_code ?? 'failed'}`)
		.join('; ');

	throw new NodeApiError(this.getNode(), body as JsonObject, {
		message: 'No platform returned results',
		description: reasons,
		itemIndex,
	});
}

// A platform that failed for a transient reason is asked once more on its own and merged
// back in. Only the first page is retried: a later page has no cursor for the failed
// platform, so retrying it would refetch page one. Failed platforms spend no credits.
async function retryTransientFailures(
	body: IDataObject,
	baseQs: IDataObject,
	request: DataRequest,
): Promise<IDataObject> {
	const statuses = platformStatuses(body);
	const retryable = statuses.filter(
		(status) => !status.success && TRANSIENT_ERROR_CODES.includes(status.error_code ?? ''),
	);
	if (retryable.length === 0) return body;

	let retried: IDataObject;
	try {
		retried = await request('/data/posts', {
			...baseQs,
			platforms: retryable.map((status) => status.platform).join(','),
		});
	} catch {
		// The retry is a best effort: keep the first answer and its failure statuses.
		return body;
	}

	const retriedStatuses = new Map(
		platformStatuses(retried).map((status) => [status.platform, status]),
	);
	return {
		...body,
		data: [...records(body), ...records(retried)],
		meta: {
			...(body.meta as IDataObject),
			platforms: statuses.map((status) => retriedStatuses.get(status.platform) ?? status),
		},
	};
}

// When some platforms still failed, say so in the output instead of returning a
// silently partial result: one item per failed platform, marked with `error: true`.
function failedPlatformItems(body: IDataObject): IDataObject[] {
	return platformStatuses(body)
		.filter((status) => !status.success)
		.map((status) => ({
			platform: status.platform,
			error: true,
			error_code: status.error_code ?? 'failed',
			message: status.message ?? `${status.platform} returned no results`,
		}));
}

// A flat limit would let the first platform's page crowd out the rest, so the
// limit applies to each platform separately.
function limitPerPlatform(posts: IDataObject[], limit: number): IDataObject[] {
	const keptPerPlatform: Record<string, number> = {};
	return posts.filter((post) => {
		const platform = String(post.platform ?? '');
		keptPerPlatform[platform] = (keptPerPlatform[platform] ?? 0) + 1;
		return keptPerPlatform[platform] <= limit;
	});
}

// Follows each platform's `next_cursor` until none is left, asking only the platforms
// that still have a page. The merged body keeps the last status seen per platform.
async function fetchEveryPage(
	firstBody: IDataObject,
	baseQs: IDataObject,
	request: DataRequest,
): Promise<IDataObject> {
	const posts = [...records(firstBody)];
	const latest = new Map(platformStatuses(firstBody).map((status) => [status.platform, status]));
	let pending = platformStatuses(firstBody).filter((status) => !!status.next_cursor);

	for (let page = 1; pending.length > 0 && page < MAX_PAGES; page++) {
		const body = await request('/data/posts', {
			...baseQs,
			platforms: pending.map((status) => status.platform).join(','),
			cursor: pending.map((status) => status.next_cursor).join(','),
		});
		posts.push(...records(body));
		const statuses = platformStatuses(body);
		for (const status of statuses) {
			// A platform that fails on a later page keeps the posts it already returned.
			if (status.success) latest.set(status.platform, status);
		}
		pending = statuses.filter((status) => status.success && !!status.next_cursor);
	}

	return {
		...firstBody,
		data: posts,
		meta: { ...(firstBody.meta as IDataObject), platforms: [...latest.values()] },
	};
}

export async function runSocialDataOperation(
	this: IExecuteFunctions,
	operation: string,
	i: number,
	request: DataRequest,
): Promise<IDataObject[] | undefined> {
	const output = this.getNodeParameter('dataOptions.output', i, 'items') as string;

	if (operation === 'searchPosts') {
		const termType = this.getNodeParameter('termType', i, 'auto') as string;
		const baseQs: IDataObject = {
			term: this.getNodeParameter('term', i) as string,
			...(termType === 'auto' ? {} : { term_type: termType }),
		};
		const platforms = this.getNodeParameter('platforms', i) as string[];
		const returnAll = this.getNodeParameter('returnAll', i, false) as boolean;

		let body = await request('/data/posts', { ...baseQs, platforms: platforms.join(',') });
		body = returnAll
			? await fetchEveryPage(body, baseQs, request)
			: await retryTransientFailures(body, baseQs, request);
		failWhenEveryPlatformFailed.call(this, body, i);

		if (output === 'raw') return [body];
		const limit = this.getNodeParameter('limit', i, 50) as number;
		const posts = returnAll ? records(body) : limitPerPlatform(records(body), limit);
		return [...posts, ...failedPlatformItems(body)];
	}

	if (operation === 'lookUpProfiles') {
		const platforms = this.getNodeParameter('profilePlatforms', i) as string[];
		const body = await request('/data/profiles', {
			term: this.getNodeParameter('handles', i) as string,
			platforms: platforms.join(','),
		});
		failWhenEveryPlatformFailed.call(this, body, i);

		if (output === 'raw') return [body];
		return [...records(body), ...failedPlatformItems(body)];
	}

	return undefined;
}

export const socialDataProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['socialData'] } },
		options: [
			{
				name: 'Look Up Profiles',
				value: 'lookUpProfiles',
				action: 'Look up social profiles',
				description: 'Get the profile and follower metrics for handles on each platform',
			},
			{
				name: 'Search Posts',
				value: 'searchPosts',
				action: 'Search social posts',
				description:
					'Get recent public posts for a handle, hashtag or keyword across several social platforms in one call',
			},
		],
		default: 'searchPosts',
	},

	// ── Search Posts ───────────────────────────────────────────────
	{
		displayName: 'Term',
		name: 'term',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. #coffee, nasa or "your brand"',
		description: 'The handle, hashtag or keyword to look up. How it is read depends on Term Type.',
		displayOptions: { show: showForSearchPosts },
	},
	{
		displayName: 'Platforms',
		name: 'platforms',
		type: 'multiOptions',
		required: true,
		options: dataPostPlatformOptions,
		default: ['Instagram', 'TikTok', 'X'],
		description: 'Platforms to search. Each platform spends API credits per request.',
		displayOptions: { show: showForSearchPosts },
	},
	{
		displayName: 'Term Type',
		name: 'termType',
		type: 'options',
		// A mode picker, not an option: Reddit and Google cannot be searched without choosing one.
		noDataExpression: true,
		options: termTypeOptions,
		default: 'auto',
		description:
			'How to read the term. Reddit always needs Channel or Mentions / Keyword, and Google needs Reviews.',
		displayOptions: { show: showForSearchPosts },
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		hint: 'Follows each platform’s next page until none is left. Every extra page spends API credits again.',
		displayOptions: { show: showForSearchPosts },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1 },
		description: 'Max number of results to return',
		hint: 'Applies to each platform separately, taken from its first page, so it never spends extra credits',
		displayOptions: { show: { ...showForSearchPosts, returnAll: [false] } },
	},

	// ── Look Up Profiles ───────────────────────────────────────────
	{
		displayName: 'Handles',
		name: 'handles',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nasa, spacex',
		description: 'Up to 5 handles, separated by commas. An @ prefix is allowed; hashtags are not.',
		displayOptions: { show: showForLookUpProfiles },
	},
	{
		displayName: 'Platforms',
		name: 'profilePlatforms',
		type: 'multiOptions',
		required: true,
		options: dataProfilePlatformOptions,
		default: ['Instagram', 'TikTok', 'Twitter'],
		description: 'Platforms to look the handles up on. Each platform spends API credits.',
		displayOptions: { show: showForLookUpProfiles },
	},

	// ── Shared ─────────────────────────────────────────────────────
	{
		displayName: 'Options',
		name: 'dataOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['socialData'] } },
		options: [
			{
				displayName: 'Output',
				name: 'output',
				type: 'options',
				options: [
					{
						name: 'One Item per Result',
						value: 'items',
						description:
							'Each post, or each handle-and-platform profile group, becomes its own item',
					},
					{
						name: 'Raw Response',
						value: 'raw',
						description:
							'One item with the full response, including per-platform status and next-page cursors',
					},
				],
				default: 'items',
			},
		],
	},
];
