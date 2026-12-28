import {
	NodeConnectionTypes,
	type IDataObject,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';
import {
	webhookMethods,
	verifyDelivery,
	type DeliveryBody,
} from '../ApiForSocialMedia/shared/webhooks';

export class ApiForSocialMediaTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'API for Social Media Trigger',
		name: 'apiForSocialMediaTrigger',
		icon: { light: 'file:../../icons/apiforsocialmedia.svg', dark: 'file:../../icons/apiforsocialmedia.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{ $parameter["events"].join(", ") }}',
		description:
			'Starts the workflow when a post goes live or fails, or a channel needs reconnecting',
		defaults: {
			name: 'API for Social Media Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'apiForSocialMediaApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'API for Social Media only delivers to HTTPS URLs. n8n Cloud works as is; a self-hosted n8n needs a public HTTPS address (set WEBHOOK_URL).',
				name: 'httpsNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: [
					{
						name: 'Channel Expired',
						value: 'publishing.channel.expired',
						description: 'A publishing channel lost its authorization and must be reconnected',
					},
					{
						name: 'Post Failed',
						value: 'publishing.post.failed',
						description: 'A post failed on at least one channel once every channel answered',
					},
					{
						name: 'Post Published',
						value: 'publishing.post.published',
						description: 'A post went live on its channels',
					},
				],
				default: ['publishing.post.published', 'publishing.post.failed'],
			},
		],
	};

	webhookMethods = webhookMethods;

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		if (!(await verifyDelivery.call(this))) return { noWebhookResponse: true };

		const body = this.getBodyData() as unknown as DeliveryBody;
		const events = this.getNodeParameter('events') as string[];
		const isTest = body.data?.test === true;

		if (!isTest && !events.includes(body.event)) return { webhookResponse: 'ignored' };

		// One item per delivery: the post (or channel) itself, with the event alongside.
		const subject = (body.data?.post ?? body.data?.channel) as IDataObject | undefined;
		if (isTest || !subject) return { workflowData: [[{ json: body as unknown as IDataObject }]] };

		return {
			workflowData: [
				[
					{
						json: {
							...subject,
							event_id: body.id,
							event: body.event,
							occurred_at: body.occurred_at,
						},
					},
				],
			],
		};
	}
}
