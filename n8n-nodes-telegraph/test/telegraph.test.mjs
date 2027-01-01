// Runs the built node with a fake n8n context: no network and no paid question.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { TelegraphProtocol } = require('../dist/nodes/TelegraphProtocol/TelegraphProtocol.node.js');
const { TelegraphProtocolApi } = require('../dist/credentials/TelegraphProtocolApi.credentials.js');

// The shape of a real reply to a plain question. The node adds `fulfillment` only when it checked for missing parts.
const REPLY = {
	result: {
		result: { answer: 'One euro buys about 1.1 US dollars.' },
		miner_name: 'fx',
		miner_id: 7,
		intent: 'FX_NOW',
		cost_usd: 0.01,
		signal_hash: '0xabc',
		payments: [{ amount: 0.01 }],
	},
	receipt: { id: 'r1' },
};
const ok = async () => ({ statusCode: 200, body: REPLY });
const refuse = (statusCode, message) => async () => ({ statusCode, body: { message } });

async function run({ params = [{}], reply = ok, continueOnFail = false, executionId = '1' } = {}) {
	const defaults = { operation: 'ask', question: 'EUR to USD?', maxCostUsd: 0.05, simplify: true };
	const sent = [];
	const context = {
		getInputData: () => params.map(() => ({ json: {} })),
		getNodeParameter: (name, i) => ({ ...defaults, ...params[i] })[name],
		getNode: () => ({
			id: 'n1',
			name: 'Telegraph Protocol',
			type: 't',
			typeVersion: 1,
			parameters: {},
		}),
		getWorkflow: () => ({ id: 'w1' }),
		getExecutionId: () => executionId,
		getWorkflowDataProxy: () => ({ $runIndex: 0 }),
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (credential, options) => {
				sent.push({ credential, ...options });
				return await reply(options);
			},
		},
	};
	let output, error;
	try {
		[output] = await new TelegraphProtocol().execute.call(context);
	} catch (e) {
		error = e;
	}
	return { sent, output, error };
}

test('asks once, with the cap and a key, and returns the simplified answer', async () => {
	const { sent, output } = await run();
	assert.equal(sent.length, 1);
	assert.equal(sent[0].url, 'https://backend.telegraphprotocol.com/engine/ask');
	assert.equal(sent[0].credential, 'telegraphProtocolApi');
	const { idempotencyKey, ...body } = sent[0].body;
	assert.deepEqual(body, { query: 'EUR to USD?', maxBudgetUsd: 0.05 });
	assert.match(idempotencyKey, /^[0-9a-f]{64}$/); // the account takes 8 to 100 characters
	assert.equal(output[0].json.answer, 'One euro buys about 1.1 US dollars.');
	assert.equal(output[0].json.status, 'answered');
	assert.equal(output[0].json.cost_usd, 0.01);
	assert.deepEqual(output[0].pairedItem, { item: 0 });
});

test('a partial answer says so and names what is missing; an answer with fields keeps them', async () => {
	const reply = async () => ({
		statusCode: 200,
		body: {
			result: {
				result: { rate: 1.1, as_of: '2026-12-29' },
				fulfillment: { status: 'partial', missing_ids: ['volume'] },
			},
		},
	});
	const { json } = (await run({ reply })).output[0];
	assert.deepEqual(json.answer, { rate: 1.1, as_of: '2026-12-29' });
	assert.equal(json.status, 'partial');
	assert.deepEqual(json.missing, ['volume']);
});

test('the answer is the text when there is one, with its other fields beside it', async () => {
	const result = { answer: 'BTC is at 97,000 US dollars.', price_usd: 97000 };
	const { json } = (
		await run({ reply: async () => ({ statusCode: 200, body: { result: { result } } }) })
	).output[0];
	assert.equal(json.answer, 'BTC is at 97,000 US dollars.');
	assert.deepEqual(json.data, { price_usd: 97000 });
});

test('raw output returns the whole reply', async () => {
	assert.deepEqual((await run({ params: [{ simplify: false }] })).output[0].json, REPLY);
});

test('a retry of the same run repeats its key; items and new runs get their own', async () => {
	const keys = async (o) => (await run(o)).sent.map((s) => s.body.idempotencyKey);
	const [first] = await keys();
	assert.deepEqual(await keys(), [first]);
	const two = await keys({ params: [{}, {}] });
	assert.equal(two[0], first);
	assert.notEqual(two[1], first);
	assert.notEqual((await keys({ executionId: '2' }))[0], first);
});

test('an empty question or a bad cap sends nothing', async () => {
	for (const bad of [
		{ question: '  ' },
		{ maxCostUsd: 0 },
		{ maxCostUsd: 'x' },
		{ maxCostUsd: undefined },
	]) {
		const { sent, error } = await run({ params: [bad] });
		assert.equal(sent.length, 0);
		assert.match(error.description, /Nothing was sent or charged/);
	}
});

test('says whether a failed question may have been charged', async () => {
	const cases = [
		[refuse(401, 'bad key'), /Check the API key.*Nothing was charged/],
		[refuse(400, 'budget too high'), /^Nothing was charged/],
		[refuse(400, 'Payment or engine call failed: x'), /may have been charged/],
		[refuse(409, 'already submitted'), /repeat was not charged/],
		[refuse(504, 'timeout'), /may have been charged/],
		[async () => Promise.reject(new Error('socket hang up')), /may have been charged/],
	];
	for (const [reply, expected] of cases) {
		const { sent, error } = await run({ reply });
		assert.equal(sent.filter((s) => s.method === 'POST').length, 1); // never resent by the node itself
		assert.match(error.description, expected);
	}
});

test('a retry gets back the answers already paid for, and asks only what failed', async () => {
	const saved = new Map(); // what the account keeps: idempotency key -> reply
	let limited = true;
	const reply = async ({ url, body }) => {
		const key = new URL(url).searchParams.get('idempotencyKey');
		if (key) return { statusCode: 200, body: { asks: saved.has(key) ? [{ id: key }] : [] } };
		if (!body) return { statusCode: 200, body: { status: 'ok', ...saved.get(url.split('/').pop()) } };
		if (saved.has(body.idempotencyKey)) return { statusCode: 409, body: { message: 'submitted' } };
		if (body.query === 'q3' && limited) {
			limited = false;
			return { statusCode: 429, body: { message: 'too many' } };
		}
		saved.set(body.idempotencyKey, { result: { result: { answer: `a ${body.query}` } } });
		return { statusCode: 200, body: saved.get(body.idempotencyKey) };
	};
	const params = [{ question: 'q1' }, { question: 'q2' }, { question: 'q3' }];
	assert.match((await run({ params, reply })).error.message, /too many/);
	const { output, error } = await run({ params, reply });
	assert.equal(error, undefined);
	assert.deepEqual(
		output.map((o) => o.json.answer),
		['a q1', 'a q2', 'a q3'],
	);
	assert.equal(saved.size, 3); // each question was paid once
});

test('a reply with no answer in it is an error, not an answer', async () => {
	for (const body of ['<html>sign in</html>', '', null, {}, { result: {} }]) {
		const { output, error } = await run({ reply: async () => ({ statusCode: 200, body }) });
		assert.equal(output, undefined);
		assert.match(error.description, /may have been charged/);
	}
});

test('a reply that says nothing could answer keeps its status', async () => {
	const body = { result: { result: null, fulfillment: { status: 'unavailable' } } };
	const { output } = await run({ reply: async () => ({ statusCode: 200, body }) });
	assert.equal(output[0].json.status, 'unavailable');
});

test('a repeat whose saved answer cannot be read says so', async () => {
	const reply = async ({ method }) => {
		if (method === 'GET') throw new Error('socket hang up');
		return { statusCode: 409, body: { message: 'already submitted' } };
	};
	assert.match((await run({ reply })).error.description, /repeat was not charged/);
});

test('continue on fail keeps the other items', async () => {
	const { output } = await run({ params: [{ question: '' }, {}], continueOnFail: true });
	assert.match(output[0].json.error, /Question/);
	assert.equal(output[1].json.answer, 'One euro buys about 1.1 US dollars.');
});

test('the API key is a password field sent as a bearer token', () => {
	const c = new TelegraphProtocolApi();
	assert.equal(c.properties[0].typeOptions.password, true);
	assert.equal(c.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiKey}}');
});
