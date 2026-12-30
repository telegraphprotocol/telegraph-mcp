import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class TelegraphProtocolApi implements ICredentialType {
	name = 'telegraphProtocolApi';

	displayName = 'Telegraph Protocol API';

	icon = {
		light: 'file:../icons/telegraph.svg',
		dark: 'file:../icons/telegraph.dark.svg',
	} as const;

	documentationUrl =
		'https://github.com/telegraphprotocol/telegraph-mcp/tree/main/n8n-nodes-telegraph#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Create one at <a href="https://anjoman.ai/dashboard/api-keys" target="_blank">anjoman.ai</a>. It starts with "anjoman_". Questions are paid from that account.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://backend.telegraphprotocol.com',
			url: '/engine/escrow/balance',
		},
	};
}
