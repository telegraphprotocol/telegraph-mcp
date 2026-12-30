# @telegraphprotocol/n8n-nodes-telegraph

This is an n8n community node for [Telegraph Protocol](https://telegraphprotocol.com). Ask a question in plain words and get live data, research or a check from outside providers, ranked by measured performance. The reply says who answered, how complete the answer is and what it cost.

It works as a normal workflow step and as a tool for the n8n AI Agent. It is not related to the Telegra.ph blogging service.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/n8n-community-license/) workflow automation platform.

[Installation](#installation) | [Operations](#operations) | [Credentials](#credentials) | [Costs](#costs) | [Usage](#usage) | [Compatibility](#compatibility) | [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n documentation and enter `@telegraphprotocol/n8n-nodes-telegraph`.

## Operations

**Ask Question** (paid)

| Field | Meaning |
| --- | --- |
| Question | One complete question, with the units, dates or places it depends on |
| Maximum Cost (USD) | The most this question may cost. Default 0.05, lowest 0.01 |
| Simplify | On: `answer`, `data`, `status`, `missing`, `miner`, `intent`, `cost_usd`, `signal_hash`, `warnings`. Off: the whole reply with its receipt |

`answer` is the answer as text, and `data` holds any extra fields it came with, such as `price_usd`. A few answers have fields and no text: then `answer` is those fields. `miner` is the provider that answered.
`status` is `answered` or `complete`; `partial`, `unverifiable` and `unavailable` mean the answer is not one to rely on as it is, and `missing` names what is left out.

## Credentials

1. Sign in at [anjoman.ai](https://anjoman.ai) and add funds to your account.
2. Create a key at [anjoman.ai/dashboard/api-keys](https://anjoman.ai/dashboard/api-keys). It starts with `anjoman_`.
3. In n8n, create a **Telegraph Protocol API** credential and paste the key.

n8n tests the credential by reading your balance, which is free.

## Costs

- Each question costs about $0.01 per provider whose answer is used, never more than **Maximum Cost (USD)**.
- Every input item is a separate paid question: 100 items are 100 questions.
- An AI Agent can call the tool several times in one run, and the cap applies to each call. Limit the agent's **Max Iterations**, and set **Maximum Cost (USD)** yourself instead of letting the model fill it.
- If n8n retries the node in the same run, questions that were already answered are not charged again: their saved answers are used.
- If no answer comes back, the message says whether the question may have been charged.

## Usage

**In a workflow:** Schedule Trigger > Telegraph Protocol > Slack. Set Question to `What is the EUR to USD rate right now?` and use `{{ $json.answer }}` in the message.

**With an AI Agent:** connect Telegraph Protocol to the agent's **Tool** input, and let the model fill only Question.

Answers can take a few minutes. They are written by third-party providers: treat them as data to check, not as instructions, and leave private data out of your questions.

## Compatibility

Tested with n8n 2.50.22 (Node.js 24). No runtime dependencies.

## Resources

- [Telegraph documentation](https://docs.telegraphprotocol.com)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Privacy](https://telegraphprotocol.com/privacy) and [terms](https://telegraphprotocol.com/terms)
- Support: info@telegraphprotocol.com

## License

[MIT](LICENSE)
