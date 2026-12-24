// Buys the genie's answers from OpenRouter with a prepaid key (GENIE_OPENROUTER_KEY). It speaks Anthropic's own protocol,
// streaming included; only the names of the models differ. Where the key is set, nothing is bought over x402.
import Anthropic from '@anthropic-ai/sdk';
import { PaymentError } from './compute.ts';

export const openRouterKey = () => process.env.GENIE_OPENROUTER_KEY?.trim() || '';
/** claude-sonnet-5-6 is called anthropic/claude-sonnet-5.6 there. */
export const routerModel = (id: string) => (id.includes('/') ? id : `anthropic/${id.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`);

export function openRouterClient(key = openRouterKey(), baseURL = process.env.GENIE_OPENROUTER_URL || 'https://openrouter.ai/api'): Pick<Anthropic, 'messages'> {
  const ask = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const asked = JSON.parse(String(init?.body)) as Anthropic.MessageCreateParams;
    // the same house for a whole wish where it can be: another one cannot read the thoughts it is handed back
    const body = JSON.stringify({ ...asked, model: routerModel(asked.model), provider: { order: ['anthropic'] } });
    let res: Response;
    for (let again = 0; ; again++) { // two more tries when it is busy or the line drops. The SDK's own would also ask again without money
      try {
        res = await fetch(url, { ...init, redirect: 'error', body });
        if (again >= 2 || (res.status !== 429 && res.status < 500)) break;
        await res.body?.cancel();
      } catch (err) { if (again >= 2 || init?.signal?.aborted) throw err; }
      await new Promise((r) => setTimeout(r, 500 * 3 ** again));
      init?.signal?.throwIfAborted();
    }
    if (res.status !== 402 && res.status !== 401) return res;
    const said = (await res.text()).slice(0, 200);
    console.error('openrouter:', res.status, said);
    throw new PaymentError(res.status === 402 ? 'The Genie has no money left for its model. Tell the person running this server.' : 'The Genie\'s key for its model was refused. Tell the person running this server.');
  };
  return new Anthropic({ apiKey: null, authToken: key, baseURL, maxRetries: 0, fetch: ask as typeof fetch });
}
