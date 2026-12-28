import { AiSettings } from '../../types';
import { DEFAULT_GEMINI_MODEL } from '../service';
import { resolveGeminiConfig } from '../services/geminiReasoningService';

export type TaskComplexity = 'fast_text' | 'simple_update' | 'full_draft' | 'deep_strategy';

export interface RouteDecision {
  provider: 'gemini';
  mode: 'fast' | 'deep';
  model: string;
  numCtx: number;
  numPredict: number;
  think: boolean;
  temperature: number;
}

const DEEP_KEYWORDS =
  /\b(strategi|strategy|branding|positioning|marketing|campaign|kampanye|analisis|analysis|swot|stp|funnel|evaluasi|evaluation|peluncuran|launch|content strategy|visual marketing|rencana|plan|roadmap|eksekusi|execution|90[\s-]*(?:day|hari)|departemen|department)\b/i;

export function classifyTaskComplexity(
  intent: 'create_project' | 'update_project' | 'analyze_or_chat',
  instruction: string,
): TaskComplexity {
  if (intent === 'create_project') return 'full_draft';
  if (DEEP_KEYWORDS.test(instruction) || instruction.length > 180) return 'deep_strategy';
  if (intent === 'update_project') return 'simple_update';
  return 'fast_text';
}

/**
 * Routes all Workflow Agent reasoning tasks strictly to Gemini (Primary Thinking Engine).
 * Never routes reasoning tasks to local Ollama.
 */
export function routeModelTask(
  complexity: TaskComplexity,
  aiSettings: AiSettings,
  _installedModels: string[] = [],
): RouteDecision {
  const cfg = resolveGeminiConfig(aiSettings);
  const userMode = aiSettings.thinkingMode || 'auto';

  const isDeep =
    userMode === 'deep'
      ? true
      : userMode === 'fast'
        ? false
        : complexity === 'full_draft' || complexity === 'deep_strategy';

  const fastModel = cfg.model || DEFAULT_GEMINI_MODEL;
  const deepModel = cfg.deepModel || fastModel;

  if (!isDeep) {
    return {
      provider: 'gemini',
      mode: 'fast',
      model: fastModel,
      numCtx: 32768,
      numPredict: complexity === 'fast_text' ? 2560 : 3072,
      think: false,
      temperature: 0.2,
    };
  }

  return {
    provider: 'gemini',
    mode: 'deep',
    model: deepModel,
    numCtx: 32768,
    numPredict: complexity === 'full_draft' ? 6144 : 5120,
    think: userMode === 'deep' && complexity === 'deep_strategy',
    temperature: complexity === 'full_draft' ? 0.2 : 0.3,
  };
}
