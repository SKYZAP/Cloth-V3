import type { ProviderPreset } from '@shared/types'

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', needsKey: true, hint: 'Responses API (API key or ChatGPT OAuth)', builtinProviderId: 'openai', oauth: true, category: 'cloud' },
  { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', needsKey: true, hint: 'Messages API (API key or Claude Pro/Max OAuth)', builtinProviderId: 'anthropic', oauth: true, category: 'cloud' },
  { id: 'google', label: 'Google Gemini', kind: 'google', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', needsKey: true, hint: 'Native Gemini API (thinking, caching, vision)', builtinProviderId: 'google', category: 'cloud' },
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true, hint: 'Hosted router (400+ models, API key or OAuth)', builtinProviderId: 'openrouter', oauth: true, category: 'cloud' },
  { id: 'openai-codex', label: 'OpenAI Codex', kind: 'openai-codex', baseUrl: 'https://chatgpt.com/backend-api', needsKey: false, hint: 'ChatGPT Plus/Pro subscription via OAuth', builtinProviderId: 'openai-codex', oauth: true, category: 'cloud' },
  { id: 'github-copilot', label: 'GitHub Copilot', kind: 'openai-compatible', baseUrl: 'https://api.githubcopilot.com', needsKey: false, hint: 'GitHub Copilot subscription via OAuth', builtinProviderId: 'github-copilot', oauth: true, category: 'cloud' },
  { id: 'deepseek', label: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', needsKey: true, hint: 'DeepSeek Chat & Reasoner', builtinProviderId: 'deepseek', category: 'cloud' },
  { id: 'xai', label: 'xAI (Grok)', kind: 'openai-compatible', baseUrl: 'https://api.x.ai/v1', needsKey: true, hint: 'Grok models (API key or SuperGrok OAuth)', builtinProviderId: 'xai', oauth: true, category: 'cloud' },
  { id: 'mistral', label: 'Mistral', kind: 'mistral', baseUrl: 'https://api.mistral.ai/v1', needsKey: true, hint: 'Native Mistral Conversations API', builtinProviderId: 'mistral', category: 'cloud' },
  { id: 'groq', label: 'Groq', kind: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true, hint: 'Ultra-fast LPU inference', builtinProviderId: 'groq', category: 'cloud' },
  { id: 'cerebras', label: 'Cerebras', kind: 'openai-compatible', baseUrl: 'https://api.cerebras.ai/v1', needsKey: true, hint: 'High-speed wafer-scale inference', builtinProviderId: 'cerebras', category: 'cloud' },
  { id: 'amazon-bedrock', label: 'Amazon Bedrock', kind: 'amazon-bedrock', baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com', needsKey: false, hint: 'AWS Converse Stream (uses AWS credentials/env)', builtinProviderId: 'amazon-bedrock', category: 'cloud' },
  { id: 'google-vertex', label: 'Google Vertex AI', kind: 'google-vertex', baseUrl: 'https://us-central1-aiplatform.googleapis.com', needsKey: false, hint: 'Google Cloud Vertex AI (uses ADC / GOOGLE_CLOUD_PROJECT)', builtinProviderId: 'google-vertex', category: 'cloud' },
  { id: 'azure', label: 'Azure OpenAI', kind: 'azure', baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1', needsKey: true, hint: 'Azure OpenAI Responses API', builtinProviderId: 'azure', category: 'cloud' },
  { id: 'lemonade', label: 'Lemonade Server', kind: 'openai-compatible', baseUrl: 'http://localhost:13305/api/v1', needsKey: false, hint: 'Local multi-backend server (GPU/NPU/CPU) on :13305', category: 'local' },
  { id: 'lmstudio', label: 'LM Studio', kind: 'openai-compatible', baseUrl: 'http://localhost:1234/v1', needsKey: false, hint: 'Local server — start it from the Developer tab', category: 'local' },
  { id: 'ollama', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', needsKey: false, hint: 'Local server on :11434', category: 'local' },
  { id: 'llamacpp', label: 'llama.cpp server', kind: 'openai-compatible', baseUrl: 'http://localhost:8080/v1', needsKey: false, hint: 'llama-server --port 8080', category: 'local' },
  { id: 'vllm', label: 'vLLM / oMLX', kind: 'openai-compatible', baseUrl: 'http://localhost:8000/v1', needsKey: false, hint: 'vllm serve or oMLX on :8000', category: 'local' },
  { id: 'litellm', label: 'LiteLLM', kind: 'openai-compatible', baseUrl: 'http://localhost:4000/v1', needsKey: false, hint: 'LiteLLM Proxy on :4000: a virtual key, or the master key', category: 'gateway' },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', kind: 'openai-compatible', baseUrl: 'http://localhost:5000/v1', needsKey: false, hint: 'Any /v1/chat/completions endpoint', category: 'gateway' }
]
