/** What the site says about languages. A test compares it with the parser's own list. */
export const LANGUAGES = {
  full: ['JavaScript', 'TypeScript', 'Python', 'Go', 'Java', 'Rust', 'Ruby', 'PHP'],
  structure: ['C', 'C++', 'C#', 'Kotlin', 'Swift'],
};
export const PROVIDERS: [name: string, about: string][] = [
  ['OpenAI', 'Reviews, chat and embeddings.'],
  ['Anthropic', 'Reviews and chat.'],
  ['Google Gemini', 'Reviews, chat and embeddings.'],
  ['Ollama', 'Models on your own hardware, when you run the server.'],
  ['OpenAI-compatible', 'Any other endpoint that speaks the same protocol.'],
];
