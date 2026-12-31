Patch runs on your own AI provider. Reviews, chat and written fixes start working when your organization has a provider and a chat model. The provider bills you directly.

## Add your provider

You need to be an admin of the organization.

1. Open **Settings** and choose **Add provider**.
2. Pick a type, and enter a name and an API key.
3. Choose **Test connection**. This asks the provider for its list of models.
4. Choose **Add model** and enter the model ID.
5. Under **Routing**, pick a model for each purpose.

Your code goes only to the providers you add. If you add a chat model but no embedding model, semantic search is off and Patch finds related code through imports and symbols.

| Type | Reviews and chat | Embeddings |
|---|---|---|
| OpenAI | Yes | Yes |
| Anthropic | Yes | No |
| Google Gemini | Yes | Yes |
| OpenAI-compatible | Yes | If the endpoint has them |
| Ollama | Yes | Yes |

Ollama can be added only by the administrator of the server, because it runs on a private address. An address you enter for your organization must use https and must be public.

The administrator of a server can choose to share its models. Then an organization without a provider uses those, and **Settings** says so.

## Routing and fallbacks

Each purpose has its own list: the four effort levels, chat, and semantic search. Patch tries the first model. If it fails or is rate limited, the next one takes over. A purpose without a list uses your first model of the right kind.

You can lower or raise the context budget for each effort level. If a model has a context window set, prompts stay below it.

## Keys

Keys are encrypted before they are stored. After that, only the last characters are shown. If you change the address of a provider, you have to enter the key again, so a stored key cannot be sent to a new address.

## Costs

Token counts are the ones the provider reports. If it reports none, Patch shows none. Costs are estimates from the prices you enter for a model, and without a price there is no estimate. The invoice of your provider is what counts.
