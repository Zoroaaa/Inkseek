import { describe, expect, it } from 'vitest';
import { resolveTaskConfig } from '../providers/ai';

describe('resolveTaskConfig', () => {
  it('外部任务模型不会污染 Workers AI 兜底模型', () => {
    const config = resolveTaskConfig(
      {
        ai_model: '@cf/qwen/qwen3.8-27b',
        ai_external_model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        ai_filename_model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        ai_filename_provider: 'external'
      },
      'filename'
    );
    expect(config.provider).toBe('external');
    expect(config.externalModel).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect(config.workersModel).toBe('@cf/qwen/qwen3.8-27b');
  });

  it('任务级模型覆盖为 @cf/ 时才用于 Workers AI', () => {
    const config = resolveTaskConfig(
      {
        ai_model: '@cf/qwen/qwen3.8-27b',
        ai_external_model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        ai_classify_model: '@cf/custom/model'
      },
      'classify'
    );
    expect(config.workersModel).toBe('@cf/custom/model');
    expect(config.externalModel).toBe('nvidia/nemotron-3.5-super-vl-120b-a12b');
  });
});
