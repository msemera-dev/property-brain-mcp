import type { Config } from "./config.js";

export type Tier = "fast" | "strong";

export interface Completion {
  text: string;
  inputTokens: number;
  outputTokens: number;
  truncated: boolean;
}

export interface Provider {
  model: string;
  /** USD per million tokens. Undefined when unknown, so cost is never guessed. */
  price?: { input: number; output: number };
  complete(system: string, prompt: string): Promise<Completion>;
}

// Anthropic list prices when written (December 2026), for prompts under 100k tokens.
// Check https://platform.claude.com/docs/en/about-claude/pricing before relying on them.
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
};

async function postJson(fetchFn: typeof fetch, url: string, headers: Record<string, string>, body: unknown) {
  const response = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  // The response body is left out on purpose: it can echo request data into logs.
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<any>;
}

export function anthropicProvider(apiKey: string, model: string, fetchFn: typeof fetch = fetch): Provider {
  return {
    model,
    price: PRICES[model],
    async complete(system, prompt) {
      const body = await postJson(
        fetchFn,
        "https://api.anthropic.com/v1/messages",
        { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        { model, max_tokens: 2048, system, messages: [{ role: "user", content: prompt }] },
      );
      const text = (body.content as { type: string; text?: string }[])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("");
      if (!text) throw new Error(`No text returned (stop reason: ${body.stop_reason})`);
      return {
        text,
        inputTokens: body.usage.input_tokens,
        outputTokens: body.usage.output_tokens,
        truncated: body.stop_reason === "max_tokens",
      };
    },
  };
}

export function ollamaProvider(baseUrl: string, model: string, fetchFn: typeof fetch = fetch): Provider {
  return {
    model,
    price: { input: 0, output: 0 },
    async complete(system, prompt) {
      const body = await postJson(fetchFn, `${baseUrl.replace(/\/$/, "")}/chat/completions`, {}, {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      });
      const text: string | undefined = body.choices?.[0]?.message?.content;
      if (!text) throw new Error("No text returned");
      return {
        text,
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
        truncated: body.choices[0].finish_reason === "length",
      };
    },
  };
}

/** Providers to try per tier, in order. Later entries are fallbacks. */
export type Routes = Record<Tier, Provider[]>;

export function createRoutes(config: Config): Routes {
  const local = config.OLLAMA_BASE_URL ? [ollamaProvider(config.OLLAMA_BASE_URL, config.OLLAMA_MODEL)] : [];
  const key = config.ANTHROPIC_API_KEY;
  const fast = key ? [anthropicProvider(key, config.ANTHROPIC_FAST_MODEL)] : [];
  const strong = key ? [anthropicProvider(key, config.ANTHROPIC_STRONG_MODEL)] : [];
  return {
    fast: [...local, ...fast, ...strong], // cheapest first
    strong: [...strong, ...fast, ...local], // most capable first
  };
}

/** A deliberately simple, predictable rule. Measure answer quality before making it smarter. */
export function chooseTier(question: string): Tier {
  return question.length > 200 || /\b(compare|why|analy[sz]e|summari[sz]e|recommend|plan|trade-?offs?)\b/i.test(question)
    ? "strong"
    : "fast";
}

export interface Routed extends Completion {
  model: string;
  costUsd: number | null;
}

export async function completeWithFallback(
  providers: Provider[],
  system: string,
  prompt: string,
  log: (message: string) => void = console.error,
): Promise<Routed | null> {
  for (const provider of providers) {
    try {
      const result = await provider.complete(system, prompt);
      const costUsd = provider.price
        ? (result.inputTokens * provider.price.input + result.outputTokens * provider.price.output) / 1_000_000
        : null;
      return { ...result, model: provider.model, costUsd };
    } catch (error) {
      log(`Model ${provider.model} failed: ${(error as Error).message}`);
    }
  }
  return null;
}
