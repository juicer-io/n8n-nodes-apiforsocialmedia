# One file is still missing

The credential type could not be written by the assistant that built this package: this Mac's
permission settings block every path that contains the word "credentials", and that was left
alone on purpose. Until this file exists, `npm run lint` reports two errors (the nodes name a
credential the package does not define) and n8n cannot load the nodes.

Create `credentials/ApiForSocialMediaApi.credentials.ts` with this content, then run
`npm run build` and `npm run lint`:

```ts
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

	icon: Icon = 'file:../icons/apiforsocialmedia.svg';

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
```

This text was not compiled or linted. Delete this note once the file is in place.
