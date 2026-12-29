import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class ApiForSocialMediaApi implements ICredentialType {
	name = 'apiForSocialMediaApi';

	displayName = 'API for Social Media API';

	icon: Icon = {
		light: 'file:../icons/apiforsocialmedia.svg',
		dark: 'file:../icons/apiforsocialmedia.svg',
	};

	documentationUrl = 'https://docs.apiforsocialmedia.com/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Create a key on the API page of your dashboard at https://app.apiforsocialmedia.com/keys',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// GET /account is the one endpoint that answers before the account has chosen a plan,
	// so a valid key passes and an invalid one gets 401.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.apiforsocialmedia.com/v1',
			url: '/account',
			method: 'GET',
		},
	};
}
