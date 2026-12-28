import type { INodePropertyOptions } from 'n8n-workflow';

// Platforms GET /data/posts reads, as listed in the API reference.
export const dataPostPlatformOptions: INodePropertyOptions[] = [
	{ name: 'Bluesky', value: 'Bluesky' },
	{ name: 'Facebook', value: 'Facebook' },
	{ name: 'Flickr', value: 'Flickr' },
	{ name: 'Giphy', value: 'Giphy' },
	{ name: 'Google Reviews', value: 'Google' },
	{ name: 'Instagram', value: 'Instagram' },
	{ name: 'LinkedIn', value: 'LinkedIn' },
	{ name: 'Pinterest', value: 'Pinterest' },
	{ name: 'Reddit', value: 'Reddit' },
	{ name: 'TikTok', value: 'TikTok' },
	{ name: 'Tumblr', value: 'Tumblr' },
	{ name: 'Vimeo', value: 'Vimeo' },
	{ name: 'X (Twitter)', value: 'X' },
	{ name: 'YouTube', value: 'YouTube' },
];

// Platforms supported by GET /data/profiles.
export const dataProfilePlatformOptions: INodePropertyOptions[] = [
	{ name: 'Bluesky', value: 'Bluesky' },
	{ name: 'Facebook', value: 'Facebook' },
	{ name: 'Google (Place Search)', value: 'Google' },
	{ name: 'Instagram', value: 'Instagram' },
	{ name: 'LinkedIn', value: 'LinkedIn' },
	{ name: 'Pinterest', value: 'Pinterest' },
	{ name: 'TikTok', value: 'TikTok' },
	{ name: 'X (Twitter)', value: 'Twitter' },
	{ name: 'YouTube', value: 'YouTube' },
];

export const termTypeOptions: INodePropertyOptions[] = [
	{
		name: 'Auto-Detect',
		value: 'auto',
		description: 'Terms starting with # are hashtags, everything else is a username',
	},
	{
		name: 'Channel',
		value: 'channel',
		description: 'A subreddit on Reddit or a channel on YouTube',
	},
	{
		name: 'Hashtag',
		value: 'hashtag',
	},
	{
		name: 'Mentions / Keyword',
		value: 'mentions',
		description: 'Keyword search on Reddit and TikTok, @mentions on X',
	},
	{
		name: 'Reviews',
		value: 'reviews',
		description: 'Google reviews for a Google Place ID',
	},
	{
		name: 'Username',
		value: 'username',
	},
];
